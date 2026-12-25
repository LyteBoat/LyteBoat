/**
 * The session index over dsh's JSONL session store and the agent catalog:
 * an agent's sessions by working directory, newest first, paged, windowed,
 * by owner, and by turn status, without eval runs, sessions no request owns, or sessions
 * another agent's requests name;
 * the bounded search; one session's timeline and its stored form; a
 * listing that follows a session written after it; and what a judge reads of
 * one ended turn.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model'
import AgentPresetRegistry from '@deepseek-ai/dsh-agent-preset-registry'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import AgentCatalogService from '@lyteboat/agent-catalog'
import type { JsonValue, LyteboatCardEmission, LyteboatRequest, LyteboatResultCard } from '@lyteboat/contracts'
import LyteboatDistroService from '@lyteboat/distro'
import SessionIndexService, { type SessionIndexQuery } from '@lyteboat/session-index'
import { MockAdapter, createLyteboatUnitHost } from '@lyteboat/testkit'
import { lyteboatTempDir } from '@lyteboat/testkit/scratch'
import ToolPolicyService from '@lyteboat/tool-policy'
import TurnOutcomeService from '@lyteboat/turn-outcome'
import { SessionLogBuilder } from './session-log-builder.ts'

afterEach(() => { vi.useRealTimers() })

interface IndexFixture {
  ctx: Context
  workdir(agentId: string): string
  write(id: string, cwd: string, build: (log: SessionLogBuilder) => SessionLogBuilder, start?: number): Promise<void>
}

async function indexFixture(): Promise<IndexFixture> {
  const root = lyteboatTempDir('session-index')
  for (const id of ['alpha', 'beta']) {
    mkdirSync(join(root, 'agents', id), { recursive: true })
    writeFileSync(join(root, 'agents', id, 'agent.cordis.yml'), '[]\n')
  }
  const ctx = await createLyteboatUnitHost(new MockAdapter([]))
  await ctx.plugin(Loader)
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions') })
  await ctx.plugin(AgentPresetRegistry, { default: 'none' })
  await ctx.plugin(AgentDefaultModelConfig, { provider: 'mock', model: 'mock' })
  await ctx.plugin(AgentCatalogService, { roots: [join(root, 'agents')], workdirsDir: join(root, 'workdirs') })
  await ctx.plugin(LyteboatDistroService)
  await ctx.plugin(ToolPolicyService)
  await ctx.plugin(TurnOutcomeService)
  await ctx.plugin(SessionIndexService)
  await ctx.agentCatalog.whenReady()
  const workdir = (agentId: string): string => ctx.agentCatalog.get(agentId)?.workdir ?? ''
  const write: IndexFixture['write'] = async (id, cwd, build, start = 1_000) => {
    const log = build(new SessionLogBuilder(start))
    const handle = await ctx.sessionPersistence.create(log.header(id, cwd))
    await handle.append(log.events)
    await handle.close()
  }
  return { ctx, workdir, write }
}

const asked = (who: LyteboatRequest['owner'], extra: Partial<LyteboatRequest> = {}): LyteboatRequest => ({ ...who === undefined ? {} : { owner: who }, ...extra })
const alice = { kind: 'user' as const, id: 'alice' }
const bob = { kind: 'user' as const, id: 'bob' }

/** The open step's answer calls a tool, which fails. */
function failTool(log: SessionLogBuilder): SessionLogBuilder {
  return log.assistant('', { calls: [{ id: 'c1', name: 'lookup', arguments: '{}' }] }).toolCall('c1', 'lookup', '{}').toolResult('c1', 'boom', { isError: true })
}

async function threeSessions(index: IndexFixture): Promise<void> {
  const alpha = index.workdir('alpha')
  await index.write('s-old', alpha, log => log.turnStart().stepStart().user('第一个问题', asked(alice, { traceId: 'trace-001' })).assistant('答').turnEnd(), 1_000)
  await index.write('s-mid', alpha, log => log.turnStart().stepStart().user('第二个问题', asked(bob)).assistant('答').turnEnd(), 2_000)
  await index.write('s-new', alpha, log => log.turnStart().stepStart().user('第三个问题', asked(alice)).assistant('答').turnEnd(), 3_000)
  await index.write('s-eval', alpha, log => log.turnStart().stepStart().user('eval case', asked({ kind: 'system', id: 'eval' })).assistant('答').turnEnd(), 4_000)
  await index.write('s-beta-named', alpha, log => log.turnStart().stepStart().user('sent to beta', asked(alice, { agent: { id: 'beta', digest: `sha256:${'0'.repeat(64)}` } })).turnEnd(), 5_000)
  await index.write('s-beta', index.workdir('beta'), log => log.turnStart().stepStart().user('beta question', asked(alice)).turnEnd(), 6_000)
  // An eval that broke after opening its case's session leaves it with no request, hence no owner.
  await index.write('s-orphan', alpha, log => log, 7_000)
}

describe('the session index', () => {
  it('lists an agent\'s sessions newest first, without eval runs, sessions no request owns, or sessions its requests address to another agent', async () => {
    const index = await indexFixture()
    await threeSessions(index)

    const answer = await index.ctx.sessionIndex.list('alpha', { limit: 50, offset: 0 })
    const orphan = await index.ctx.sessionIndex.detail('alpha', 's-orphan')

    expect(answer?.sessions.map(session => session.sessionId)).toEqual(['s-new', 's-mid', 's-old'])
    expect(orphan).toBeUndefined()
    expect(answer).toMatchObject({ total: 3, hasMore: false })
    expect(answer?.sessions[0]).toMatchObject({ owner: alice, firstMessage: '第三个问题', messageCount: 2, turnCount: 1, openTurn: false })
    expect((await index.ctx.sessionIndex.list('beta', { limit: 50, offset: 0 }))?.sessions.map(session => session.sessionId)).toEqual(['s-beta'])
  })

  it('shows no native dsh session, even one run in the agent\'s working directory', async () => {
    const index = await indexFixture()
    await index.write('s-native', index.workdir('alpha'), log => log.turnStart().stepStart().user('fix the build').assistant('done').turnEnd())

    const listed = await index.ctx.sessionIndex.list('alpha', { limit: 50, offset: 0 })
    const found = await index.ctx.sessionIndex.find('alpha', 'fix the build', { limit: 50, offset: 0 })

    expect(listed?.sessions).toEqual([])
    expect(found?.sessions).toEqual([])
    expect(await index.ctx.sessionIndex.detail('alpha', 's-native')).toBeUndefined()
  })

  it('pages, windows by the last update, and filters by owner', async () => {
    const index = await indexFixture()
    await threeSessions(index)

    const first = await index.ctx.sessionIndex.list('alpha', { limit: 2, offset: 0 })
    const second = await index.ctx.sessionIndex.list('alpha', { limit: 2, offset: 2 })
    const windowed = await index.ctx.sessionIndex.list('alpha', { since: 1_500, until: 2_500, limit: 50, offset: 0 })
    const bobs = await index.ctx.sessionIndex.list('alpha', { owner: bob, limit: 50, offset: 0 })

    expect(first).toMatchObject({ total: 3, hasMore: true })
    expect(first?.sessions.map(session => session.sessionId)).toEqual(['s-new', 's-mid'])
    expect(second?.sessions.map(session => session.sessionId)).toEqual(['s-old'])
    expect(second?.hasMore).toBe(false)
    expect(windowed?.sessions.map(session => session.sessionId)).toEqual(['s-mid'])
    expect(bobs?.sessions.map(session => session.sessionId)).toEqual(['s-mid'])
  })

  it('filters by turn status before paging: the window bounds when such a turn started, and two statuses need a turn of each', async () => {
    const index = await indexFixture()
    const alpha = index.workdir('alpha')
    const failing = (log: SessionLogBuilder, question: string): SessionLogBuilder => log.turnStart().stepStart().user(question, asked(alice)).turnEnd('error')
    const refused = (log: SessionLogBuilder): SessionLogBuilder => log.turnStart().stepStart().user('买股票', asked(alice)).assistant('帮不了', { byAdmission: true }).turnEnd()
    const fine = (log: SessionLogBuilder): SessionLogBuilder => log.turnStart().stepStart().user('问题', asked(alice)).assistant('答').turnEnd()
    await index.write('s-fine', alpha, fine, 1_000)
    await index.write('s-tool', alpha, log => failTool(log.turnStart().stepStart().user('查', asked(bob))).stepStart().assistant('出错了').turnEnd(), 2_000)
    // Errored at 3000, then still in use long after.
    await index.write('s-both', alpha, log => fine(refused(failing(log, '第一次').after(1_000)).after(50_000)), 3_000)
    await index.write('s-running', alpha, log => failTool(log.turnStart().stepStart().user('还在跑', asked(alice))), 6_000)
    await index.write('s-late', alpha, log => failing(log, '后来'), 9_000)
    const ids = async (query: Partial<SessionIndexQuery>): Promise<string[] | undefined> => (await index.ctx.sessionIndex.list('alpha', { limit: 50, offset: 0, ...query }))?.sessions.map(session => session.sessionId)

    const page = await index.ctx.sessionIndex.list('alpha', { statuses: ['errored'], limit: 1, offset: 1 })
    const found = await index.ctx.sessionIndex.find('alpha', '第一次', { statuses: ['errored'], until: 3_500, limit: 50, offset: 0 })
    const notFound = await index.ctx.sessionIndex.find('alpha', '问题', { statuses: ['intercepted'], until: 3_500, limit: 50, offset: 0 })

    expect(await ids({ statuses: ['errored'] })).toEqual(['s-both', 's-late', 's-tool'])
    expect(await ids({ statuses: ['errored'], since: 2_500, until: 3_500 })).toEqual(['s-both'])
    expect(await ids({ since: 2_500, until: 3_500 })).toEqual([])
    expect(await ids({ statuses: ['errored', 'intercepted'] })).toEqual(['s-both'])
    expect(await ids({ statuses: ['errored', 'intercepted'], until: 3_500 })).toEqual([])
    expect(await ids({ statuses: ['errored'], owner: bob })).toEqual(['s-tool'])
    expect(await ids({ statuses: [] })).toHaveLength(5)
    expect(page).toMatchObject({ total: 3, hasMore: true, sessions: [{ sessionId: 's-late' }] })
    expect(found?.sessions.map(session => session.sessionId)).toEqual(['s-both'])
    expect(notFound?.sessions).toEqual([])
  })

  it('leaves imported history out of the turn statuses', async () => {
    const index = await indexFixture()
    await index.write('s-imported', index.workdir('alpha'), log => failTool(log
      .turnStart().stepStart().user('现在的问题', asked(alice)).assistant('答').turnEnd()
      .turnStart().stepStart().imported('上次的问题')).turnEnd('aborted'))

    expect((await index.ctx.sessionIndex.list('alpha', { limit: 50, offset: 0 }))?.sessions).toMatchObject([{ sessionId: 's-imported', turnCount: 2 }])
    for (const status of ['errored', 'intercepted'] as const) {
      expect((await index.ctx.sessionIndex.list('alpha', { statuses: [status], limit: 50, offset: 0 }))?.total).toBe(0)
    }
  })

  it('finds sessions by id, human message, or trace id, case-insensitively, and says where each matched', async () => {
    const index = await indexFixture()
    await threeSessions(index)

    const byQuestion = await index.ctx.sessionIndex.find('alpha', '问题', { limit: 2, offset: 0 })
    const byTrace = await index.ctx.sessionIndex.find('alpha', 'TRACE-001', { limit: 50, offset: 0 })
    const byId = await index.ctx.sessionIndex.find('alpha', 's-mid', { limit: 50, offset: 0 })
    const excluded = await index.ctx.sessionIndex.find('alpha', 'eval case', { limit: 50, offset: 0 })

    expect(byQuestion?.sessions.map(session => [session.sessionId, session.matchKind, session.matchedSnippet])).toEqual([['s-new', 'question', '第三个问题'], ['s-mid', 'question', '第二个问题']])
    expect(byQuestion?.hasMore).toBe(true)
    expect(byTrace?.sessions.map(session => [session.sessionId, session.matchKind])).toEqual([['s-old', 'trace']])
    expect(byId?.sessions.map(session => [session.sessionId, session.matchKind])).toEqual([['s-mid', 'session']])
    expect(excluded?.sessions).toEqual([])
  })

  it('answers one session\'s timeline and its stored form, and nothing for a session that is not the agent\'s', async () => {
    const index = await indexFixture()
    await threeSessions(index)

    const detail = await index.ctx.sessionIndex.detail('alpha', 's-old')
    const raw = await index.ctx.sessionIndex.raw('alpha', 's-old')

    expect(detail?.items.map(item => item.kind)).toEqual(['user', 'assistant', 'turn-end'])
    expect(detail?.summary).toMatchObject({ sessionId: 's-old', owner: alice })
    expect(raw?.header).toMatchObject({ id: 's-old', cwd: index.workdir('alpha') })
    expect(raw?.events).toHaveLength(6)
    for (const [agentId, sessionId] of [['alpha', 's-beta'], ['alpha', 's-eval'], ['alpha', 's-beta-named'], ['alpha', 'nope'], ['nobody', 's-old']] as const) {
      expect(await index.ctx.sessionIndex.detail(agentId, sessionId)).toBeUndefined()
      expect(await index.ctx.sessionIndex.raw(agentId, sessionId)).toBeUndefined()
    }
  })

  it('answers the state the session\'s tools accumulated, and shows a session whose state does not fold without one', async () => {
    const index = await indexFixture()
    const withState = (id: string, meta: JsonValue): Promise<void> => index.write(id, index.workdir('alpha'), log => log
      .turnStart().stepStart().user('看看资产', asked(alice))
      .assistant('', { calls: [{ id: 'c1', name: 'lookup', arguments: '{}' }, { id: 'c2', name: 'lookup', arguments: '{}' }] })
      .toolCall('c1', 'lookup', '{}').toolCall('c2', 'lookup', '{}')
      .toolResult('c1', 'ok', { meta: { lyteboat: { stateDelta: { 'assets.total': 5, 'assets.cash': 1 } } } })
      .toolResult('c2', 'ok', { meta })
      .turnEnd())
    await withState('s-state', { lyteboat: { stateDelta: { 'assets.cash': 2 } } })
    await withState('s-broken', { lyteboat: { stateDelta: 'not a delta' } })

    const folded = await index.ctx.sessionIndex.detail('alpha', 's-state')
    const broken = await index.ctx.sessionIndex.detail('alpha', 's-broken')

    expect(folded?.state).toEqual({ assets: { total: 5, cash: 2 } })
    expect(broken?.state).toEqual({})
    expect(broken?.items.map(item => item.kind)).toEqual(['user', 'assistant', 'tool', 'tool', 'turn-end'])
  })

  it('answers undefined for an agent the catalog does not serve', async () => {
    const index = await indexFixture()

    expect(await index.ctx.sessionIndex.list('nobody', { limit: 50, offset: 0 })).toBeUndefined()
    expect(await index.ctx.sessionIndex.find('nobody', 'x', { limit: 50, offset: 0 })).toBeUndefined()
  })

  it('reuses a listing for two seconds, then shows a session written since', async () => {
    const now = Date.now()
    vi.useFakeTimers({ toFake: ['Date'], now })
    const index = await indexFixture()
    await threeSessions(index)
    await index.ctx.sessionIndex.list('alpha', { limit: 50, offset: 0 })
    await index.write('s-later', index.workdir('alpha'), log => log.turnStart().stepStart().user('later', asked(alice)).turnEnd(), 9_000)

    const reused = await index.ctx.sessionIndex.list('alpha', { limit: 50, offset: 0 })
    vi.setSystemTime(now + 2_001)
    const fresh = await index.ctx.sessionIndex.list('alpha', { limit: 50, offset: 0 })

    expect(reused?.total).toBe(3)
    expect(fresh?.sessions.map(session => session.sessionId)).toEqual(['s-later', 's-new', 's-mid', 's-old'])
  })
})

/** A card whose payload shows `label` over `amount`. */
function cardOf(area: string, label: string, amount: string, emission: LyteboatCardEmission = 'immediate'): LyteboatResultCard {
  return {
    surfaceId: `${area}-sess-1-abc123`, area, emission,
    payload: {
      event: 'beginRendering', version: '1.0.0', surfaceId: `${area}-sess-1-abc123`, rootComponentId: 'root',
      components: [
        { id: 'root', component: { Column: { gap: 16, children: { explicitList: ['label', 'amount'] } } } },
        { id: 'label', component: { Text: { text: { literalString: label }, fontSize: '14px' } } },
        { id: 'amount', component: { Text: { text: { literalString: amount }, color: '#000000' } } },
      ],
    },
  }
}

/** One turn: a question, a tool call that renders a card, and the answer. */
function turnWithCard(log: SessionLogBuilder, question: string, callId: string, answer: string): SessionLogBuilder {
  return log.turnStart().stepStart().user(question, asked(alice))
    .assistant('', { calls: [{ id: callId, name: 'lookup', arguments: '{}' }] }).toolCall(callId, 'lookup', '{}')
    .toolResult(callId, 'ok', { meta: { lyteboat: { cards: [cardOf('summary', 'Total', '293,828.93')] } } })
    .stepStart().assistant(answer).turnEnd()
}

/** Imported history (turn 1), then three turns of the user's own (turns 2 to 4), the second with a card. */
function fourTurns(log: SessionLogBuilder): SessionLogBuilder {
  const history = log.turnStart().stepStart().imported('上次的问题').assistant('上次的回答', { byAdmission: true }).turnEnd()
  const first = history.turnStart().stepStart().user('第一问', asked(alice)).assistant('第一答').turnEnd()
  return turnWithCard(first, '第二问', 'c2', '第二答').turnStart().stepStart().user('第三问', asked(alice)).assistant('第三答').turnEnd()
}

const noneAround = { prior: 0, nextQuestion: false }

/** One turn: a question, a tool call whose result prepares a card per area of `emissions`, and the answer. */
function turnPreparing(log: SessionLogBuilder, emissions: { [area: string]: LyteboatCardEmission }, answer: string): SessionLogBuilder {
  const cards = Object.entries(emissions).map(([area, emission]) => cardOf(area, area, '1', emission))
  return log.turnStart().stepStart().user('看看资产', asked(alice))
    .assistant('', { calls: [{ id: 'c1', name: 'lookup', arguments: '{}' }] }).toolCall('c1', 'lookup', '{}')
    .toolResult('c1', 'ok', { meta: { lyteboat: { cards } } })
    .stepStart().assistant(answer)
}

describe('the session index\'s turn material', () => {
  it('lists a completed turn\'s items in log order, with the arguments parsed, the result whole, and the card\'s text', async () => {
    const index = await indexFixture()
    const wholeResult = 'row '.repeat(20_000)
    await index.write('s-card', index.workdir('alpha'), log => log
      .turnStart().stepStart().user('看看资产', asked(alice, { traceId: 'trace-7' })).skill('overview')
      .assistant('', { calls: [{ id: 'c1', name: 'lookup', arguments: '{"range":"all"}' }, { id: 'c2', name: 'lookup', arguments: 'not json' }] })
      .toolCall('c1', 'lookup', '{"range":"all"}').toolCall('c2', 'lookup', 'not json')
      .toolResult('c1', wholeResult, { meta: { lyteboat: { cards: [cardOf('summary', 'Total', '293,828.93')], stateDelta: { 'assets.total': 5 } } } })
      .toolResult('c2', 'arguments are not JSON', { isError: true })
      .stepStart().assistant('总资产如上').turnEnd())

    const material = await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-card', turn: 1 }, noneAround)

    expect(material?.items).toEqual([
      { kind: 'user', seq: 2, text: '看看资产' },
      { kind: 'skill', seq: 3, skill: 'overview' },
      { kind: 'tool', seq: 5, callId: 'c1', name: 'lookup', arguments: { range: 'all' }, result: wholeResult, isError: false },
      { kind: 'tool', seq: 6, callId: 'c2', name: 'lookup', arguments: 'not json', result: 'arguments are not JSON', isError: true },
      { kind: 'card', seq: 7, callId: 'c1', area: 'summary', text: 'Total\n293,828.93' },
      { kind: 'assistant', seq: 11, text: '总资产如上', byAdmission: false },
    ])
    expect(material).toMatchObject({
      agentId: 'alpha', sessionId: 's-card', turn: 1, turnIndex: 1, owner: alice, traceId: 'trace-7', startedAt: 1_000, endedAt: 1_013,
      outcome: 'completed', activeSkill: 'overview', question: '看看资产', answer: '总资产如上', contextKeys: [], prior: [],
    })
    expect(material).not.toHaveProperty('error')
    expect(material).not.toHaveProperty('intake')
  })

  it('reads a turn the admission answered as rejected, with the verdict and the reply\'s card on the human message', async () => {
    const index = await indexFixture()
    const verdict = { by: 'scope-check', decision: 'reply' as const, verdict: 'out_of_scope', text: '帮不了', cards: [cardOf('notice', 'Out of scope', 'Ask about your assets')] }
    await index.write('s-refused', index.workdir('alpha'), log => log.turnStart().stepStart().user('买股票', asked(alice, { intake: verdict })).assistant('帮不了', { byAdmission: true }).turnEnd())
    const raw = await index.ctx.sessionIndex.raw('alpha', 's-refused')
    const humanMessage = raw?.events[2] as { data: { id: string } } | undefined

    const material = await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-refused', turn: 1 }, noneAround)

    expect(material).toMatchObject({ outcome: 'rejected', intake: { by: 'scope-check', decision: 'reply', verdict: 'out_of_scope' }, answer: '帮不了' })
    expect(material?.intake).not.toHaveProperty('cards')
    expect(humanMessage?.data.id).toEqual(expect.any(String))
    expect(material?.items).toEqual([
      { kind: 'user', seq: 2, text: '买股票' },
      { kind: 'card', seq: 2, callId: humanMessage?.data.id, area: 'notice', text: 'Out of scope\nAsk about your assets' },
      { kind: 'assistant', seq: 3, text: '帮不了', byAdmission: true },
    ])
  })

  it('reads an errored turn with its error, the failed call\'s error code, and an empty answer', async () => {
    const index = await indexFixture()
    await index.write('s-errored', index.workdir('alpha'), log => log
      .turnStart().stepStart().user('查一下', asked(alice))
      .assistant('', { calls: [{ id: 'c1', name: 'lookup', arguments: '{}' }] }).toolCall('c1', 'lookup', '{}')
      .toolResult('c1', 'boom', { isError: true, errorCode: 'UPSTREAM_DOWN' }).turnEnd('error'))
    await index.write('s-fine', index.workdir('alpha'), log => log.turnStart().stepStart().user('问题', asked(alice)).assistant('答').turnEnd('max-tokens'))

    const errored = await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-errored', turn: 1 }, noneAround)
    const limited = await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-fine', turn: 1 }, noneAround)

    expect(errored).toMatchObject({ outcome: 'errored', error: { code: 'UNKNOWN', message: 'the model failed' }, answer: '' })
    expect(errored?.items).toEqual([
      { kind: 'user', seq: 2, text: '查一下' },
      { kind: 'tool', seq: 4, callId: 'c1', name: 'lookup', arguments: {}, result: 'boom', isError: true, errorCode: 'UPSTREAM_DOWN' },
    ])
    expect(limited?.outcome).toBe('stopped_by_limit')
    expect(limited).not.toHaveProperty('error')
  })

  it('gives the exchanges before the turn oldest first, imported history included, and counts the turn among those that are not imported', async () => {
    const index = await indexFixture()
    await index.write('s-four', index.workdir('alpha'), fourTurns)
    const turn = (number: number, prior: number): ReturnType<SessionIndexService['turnMaterial']> => index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-four', turn: number }, { prior, nextQuestion: false })

    const lastWithTwo = await turn(4, 2)
    const lastWithAll = await turn(4, 9)
    const firstOwn = await turn(2, 2)

    expect(lastWithTwo?.prior).toEqual([{ turn: 2, question: '第一问', answer: '第一答' }, { turn: 3, question: '第二问', answer: '第二答\nTotal\n293,828.93' }])
    expect(lastWithAll?.prior.map(exchange => exchange.turn)).toEqual([1, 2, 3])
    expect(lastWithAll?.prior[0]).toEqual({ turn: 1, question: '上次的问题', answer: '上次的回答' })
    expect(lastWithTwo?.turnIndex).toBe(3)
    expect(firstOwn).toMatchObject({ turnIndex: 1, prior: [{ turn: 1, question: '上次的问题', answer: '上次的回答' }] })
    expect((await turn(4, 0))?.prior).toEqual([])
  })

  it('gives the next turn\'s question only when it is asked for and the session has one', async () => {
    const index = await indexFixture()
    await index.write('s-four', index.workdir('alpha'), fourTurns)
    const turn = (number: number, nextQuestion: boolean): ReturnType<SessionIndexService['turnMaterial']> => index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-four', turn: number }, { prior: 0, nextQuestion })

    const present = await turn(2, true)
    const absent = await turn(4, true)
    const notAsked = await turn(2, false)

    expect(present?.nextQuestion).toBe('第二问')
    expect(absent).toBeDefined()
    expect(absent).not.toHaveProperty('nextQuestion')
    expect(notAsked).not.toHaveProperty('nextQuestion')
  })

  it('follows the active skill across turns: a skill a tool call loaded becomes active at its result, and stays for a later turn', async () => {
    const index = await indexFixture()
    await index.write('s-skills', index.workdir('alpha'), log => log
      .turnStart().stepStart().user('做个规划', asked(alice)).skill('overview')
      .assistant('', { calls: [{ id: 's1', name: 'skill', arguments: '{"name":"plan"}' }, { id: 's2', name: 'skill', arguments: '{"name":"missing"}' }] })
      .toolCall('s1', 'skill', '{"name":"plan"}').toolCall('s2', 'skill', '{"name":"missing"}')
      .toolResult('s1', 'the plan skill').toolResult('s2', 'no such skill', { isError: true })
      .stepStart().assistant('好的').turnEnd()
      .turnStart().stepStart().user('继续', asked(alice)).skill('plan').assistant('继续规划').turnEnd())

    const first = await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-skills', turn: 1 }, noneAround)
    const second = await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-skills', turn: 2 }, noneAround)

    expect(first?.items.flatMap(item => item.kind === 'skill' ? [[item.seq, item.skill]] : [])).toEqual([[3, 'overview'], [7, 'plan']])
    expect(first?.activeSkill).toBe('plan')
    expect(second?.items.map(item => item.kind)).toEqual(['user', 'assistant'])
    expect(second?.activeSkill).toBe('plan')
  })

  it('throws for a session whose stored log cannot be read, which the timeline only skips', async () => {
    const index = await indexFixture()
    // dsh refuses to read back a step that closed over a tool call with no result.
    await index.write('s-corrupt', index.workdir('alpha'), log => log
      .turnStart().stepStart().user('查一下', asked(alice)).assistant('', { calls: [{ id: 'c1', name: 'lookup', arguments: '{}' }] }).toolCall('c1', 'lookup', '{}').turnEnd())

    const reading = index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-corrupt', turn: 1 }, noneAround)

    await expect(reading).rejects.toThrow(/s-corrupt/u)
    expect(await index.ctx.sessionIndex.detail('alpha', 's-corrupt')).toBeUndefined()
  })

  it('names the request context\'s keys, sorted, and none of its values', async () => {
    const index = await indexFixture()
    await index.write('s-context', index.workdir('alpha'), log => log.turnStart().stepStart().user('看看资产', asked(alice, { context: { customer: 'c-90210', channel: { name: 'app-store' } } })).assistant('答').turnEnd())

    const material = await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-context', turn: 1 }, noneAround)

    expect(material?.contextKeys).toEqual(['channel', 'customer'])
    expect(JSON.stringify(material)).not.toMatch(/c-90210|app-store/u)
  })

  it('answers undefined for a turn the session does not have, a turn still running, imported history, and a session that is not the agent\'s', async () => {
    const index = await indexFixture()
    await threeSessions(index)
    await index.write('s-four', index.workdir('alpha'), fourTurns)
    await index.write('s-running', index.workdir('alpha'), log => log.turnStart().stepStart().user('第一问', asked(alice)).assistant('第一答').turnEnd().turnStart().stepStart().user('还在跑', asked(alice)))
    const material = (agentId: string, sessionId: string, turn: number): ReturnType<SessionIndexService['turnMaterial']> => index.ctx.sessionIndex.turnMaterial({ agentId, sessionId, turn }, { prior: 2, nextQuestion: true })

    expect(await material('alpha', 's-four', 5)).toBeUndefined()
    expect(await material('alpha', 's-four', 1)).toBeUndefined()
    expect(await material('alpha', 's-running', 2)).toBeUndefined()
    expect(await material('alpha', 's-running', 1)).toMatchObject({ answer: '第一答', nextQuestion: '还在跑' })
    for (const [agentId, sessionId] of [['alpha', 's-beta'], ['alpha', 's-eval'], ['alpha', 's-beta-named'], ['alpha', 'nope'], ['nobody', 's-old']] as const) {
      expect(await material(agentId, sessionId, 1)).toBeUndefined()
    }
    expect(await material('beta', 's-beta', 1)).toMatchObject({ question: 'beta question', outcome: 'completed' })
  })

  it('leaves out a deferred_discard card no answer placed, from the turn\'s items and from the earlier turn\'s answer', async () => {
    const index = await indexFixture()
    await index.write('s-dropped', index.workdir('alpha'), log => turnPreparing(log, { offer: 'deferred_discard' }, '第一答').turnEnd()
      .turnStart().stepStart().user('第二问', asked(alice)).assistant('第二答').turnEnd())

    const dropped = await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-dropped', turn: 1 }, noneAround)
    const later = await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-dropped', turn: 2 }, { prior: 1, nextQuestion: false })

    expect(dropped?.items.map(item => item.kind)).toEqual(['user', 'tool', 'assistant'])
    expect(later?.prior).toEqual([{ turn: 1, question: '看看资产', answer: '第一答' }])
  })

  it('lists a deferred_discard card only when an answer after it wrote its own area\'s marker', async () => {
    const index = await indexFixture()
    await index.write('s-placed', index.workdir('alpha'), log => turnPreparing(log, { offer: 'deferred_discard', notice: 'deferred_discard' }, '结论\n[[card:offer]]\n收尾').turnEnd()
      .turnStart().stepStart().user('第二问', asked(alice)).assistant('第二答').turnEnd())
    await index.write('s-early', index.workdir('alpha'), log => log.turnStart().stepStart().user('看看资产', asked(alice))
      .assistant('[[card:offer]]', { calls: [{ id: 'c1', name: 'lookup', arguments: '{}' }] }).toolCall('c1', 'lookup', '{}')
      .toolResult('c1', 'ok', { meta: { lyteboat: { cards: [cardOf('offer', 'offer', '1', 'deferred_discard')] } } })
      .stepStart().assistant('收尾').turnEnd())

    const placed = await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-placed', turn: 1 }, noneAround)
    const later = await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-placed', turn: 2 }, { prior: 1, nextQuestion: false })
    const early = await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId: 's-early', turn: 1 }, noneAround)

    expect(placed?.items.filter(item => item.kind === 'card')).toEqual([{ kind: 'card', seq: 5, callId: 'c1', area: 'offer', text: 'offer\n1' }])
    expect(later?.prior).toEqual([{ turn: 1, question: '看看资产', answer: '结论\n[[card:offer]]\n收尾\noffer\n1' }])
    expect(early?.items.filter(item => item.kind === 'card')).toEqual([])
  })

  it('lists the immediate and deferred cards of a completed turn whether or not an answer wrote their markers', async () => {
    const index = await indexFixture()
    const emissions = { now: 'immediate', later: 'deferred' } as const
    const verdict = { by: 'scope-check', decision: 'reply' as const, text: '帮不了', cards: [cardOf('notice', 'notice', '1', 'deferred')] }
    await index.write('s-unmarked', index.workdir('alpha'), log => turnPreparing(log, emissions, '总资产如上').turnEnd())
    await index.write('s-marked', index.workdir('alpha'), log => turnPreparing(log, emissions, '[[card:now]]\n[[card:later]]').turnEnd())
    await index.write('s-refused', index.workdir('alpha'), log => log.turnStart().stepStart().user('买股票', asked(alice, { intake: verdict })).assistant('帮不了', { byAdmission: true }).turnEnd())
    const cardAreas = async (sessionId: string): Promise<string[] | undefined> => (await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId, turn: 1 }, noneAround))?.items.flatMap(item => item.kind === 'card' ? [item.area] : [])

    expect(await cardAreas('s-unmarked')).toEqual(['now', 'later'])
    expect(await cardAreas('s-marked')).toEqual(['now', 'later'])
    expect(await cardAreas('s-refused')).toEqual(['notice'])
  })

  it('leaves out a deferred card of a turn that did not complete unless an answer placed it', async () => {
    const index = await indexFixture()
    const emissions = { now: 'immediate', later: 'deferred', offer: 'deferred_discard' } as const
    await index.write('s-stopped', index.workdir('alpha'), log => turnPreparing(log, emissions, '写到一半').turnEnd('aborted'))
    await index.write('s-stopped-placed', index.workdir('alpha'), log => turnPreparing(log, emissions, '[[card:later]]\n写到一半').turnEnd('max-tokens'))
    const cardAreas = async (sessionId: string): Promise<string[] | undefined> => (await index.ctx.sessionIndex.turnMaterial({ agentId: 'alpha', sessionId, turn: 1 }, noneAround))?.items.flatMap(item => item.kind === 'card' ? [item.area] : [])

    expect(await cardAreas('s-stopped')).toEqual(['now'])
    expect(await cardAreas('s-stopped-placed')).toEqual(['now', 'later'])
  })
})
