/**
 * The session index over dsh's JSONL session store and the agent catalog:
 * an agent's sessions by working directory, newest first, paged, windowed,
 * by owner, and by turn status, without eval runs, sessions no request owns, or sessions
 * another agent's requests name;
 * the bounded search; one session's timeline and its stored form; and a
 * listing that follows a session written after it.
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
import type { JsonValue, LyteboatRequest } from '@lyteboat/contracts'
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
