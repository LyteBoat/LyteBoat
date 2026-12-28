/**
 * The judged turns and the scoring switch on the studio composition in
 * process (dsh-base, @lyteboat/base, @lyteboat/studio), over the database a
 * scoring process made: a viewer lists an agent's judged turns and narrows
 * them by the query's conditions, opens one turn's evaluation, and is refused
 * the switch; an editor turns the agent's scoring off and on again, each
 * change written where the scoring process reads it and audited under the
 * editor's account.
 */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { FlywheelEvaluationRecord, FlywheelTurnEvaluation } from '@lyteboat/contracts/flywheel'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import FlywheelStoreService from '@lyteboat/flywheel-store'
import FlywheelStoreAgentsService from '@lyteboat/flywheel-store/agents'
import { setStudioAccount, setStudioGrant } from '@lyteboat/studio-auth/accounts'
import { LYTEBOAT_STUDIO_BUNDLES, startComposition, type RunningComposition } from '@lyteboat/testkit/composition'
import { readJsonLines } from '@lyteboat/testkit/json-lines'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'

const AGENTS = fileURLToPath(new URL('./fixtures/agents', import.meta.url))
const MINUTE_MS = 60_000
const DAY_MS = 86_400_000

/** One answer of the Studio's API. */
interface StudioAnswer {
  status: number
  body: Record<string, unknown>
}

/** One turn of session `s1` of `helper` as a scoring process stores its evaluation. */
function scoredTurn(turn: number, askedAt: number, evaluation: Partial<FlywheelTurnEvaluation>): FlywheelEvaluationRecord {
  return {
    agentId: 'helper',
    sessionId: 's1',
    turn,
    userId: 'u1',
    askedAt,
    outcome: 'completed',
    firstTurn: turn === 1,
    questionExcerpt: `question ${String(turn)}`,
    judging: {
      evaluation: {
        boundary: 'in_scope',
        summary: `The agent answered question ${String(turn)}.`,
        capabilities: [],
        dimensionScores: { task_resolution: 5, groundedness: 4, skill_match: 5 },
        score: 4.6,
        verdict: 'good',
        verification: 'light_only',
        attributions: [],
        evidence: [{ seq: 3, role: 'assistant', excerpt: 'Here is the answer.' }],
        ...evaluation,
      },
      stamp: { model: 'mock/judge', rubricVersion: '1', promptVersion: '1' },
      modelCalls: 0,
      usedTokens: 0,
      rawOutputs: ['{"boundary":"in_scope"}'],
      cuts: [],
    },
  }
}

describe('the judged turns and the scoring switch on lyteboat studio (in process)', () => {
  const scratch = createLyteboatScratch('studio-flywheel-turns')
  /** The scoring process's side of the database: the store's services on the home's file. */
  let scoring: Context
  let studio: RunningComposition
  let origin: string
  let home: string
  let days = ''

  async function call(method: string, path: string, token: string, body?: unknown): Promise<StudioAnswer> {
    const response = await fetch(`${origin}/api/studio/${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...body === undefined ? {} : { 'content-type': 'application/json' } },
      ...body === undefined ? {} : { body: JSON.stringify(body) },
    })
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  }

  async function login(username: string): Promise<string> {
    const response = await fetch(`${origin}/api/studio/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: `pw-${username}` }) })
    expect(response.status).toBe(200)
    return (await response.json() as { token: string }).token
  }

  /** The turn numbers a listing answers, in its order. */
  function turnsOf(answer: StudioAnswer): number[] {
    return (answer.body['rows'] as { turn: number }[]).map(row => row.turn)
  }

  beforeAll(async () => {
    const run = scratch.run('studio')
    home = run.home
    for (const [username, role] of [['eve', 'editor'], ['vera', 'viewer']] as const) {
      setStudioAccount(join(home, 'studio'), username, { password: `pw-${username}` })
      setStudioGrant(join(home, 'studio'), username, role, 'cli')
    }
    scoring = new Context()
    await scoring.plugin(DatasourceSqlService, { file: join(home, 'db', 'lyteboat.sqlite') })
    await scoring.plugin(FlywheelStoreService, { migrate: true })
    await scoring.plugin(FlywheelStoreAgentsService)
    const now = Date.now()
    await scoring.flywheelStoreAgents.sync({ agentId: 'helper', skills: [], now })
    const records = [
      scoredTurn(1, now - 3 * MINUTE_MS, { score: 1.5, verdict: 'bad' }),
      scoredTurn(2, now - 2 * MINUTE_MS, { clarification: { gap: 'which order' } }),
      scoredTurn(3, now - MINUTE_MS, {}),
    ]
    for (const record of records) await scoring.flywheelStore.recordEvaluation(record, { now })
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
    // The turns were asked minutes ago, so yesterday is in the span for a run across the zone's midnight.
    days = `from=${day.format(now - DAY_MS)}&to=${day.format(now)}`
    studio = startComposition({ bundles: LYTEBOAT_STUDIO_BUNDLES, args: ['--agents', AGENTS, '--port', '0'], cwd: run.workspace, home, env: {}, timeoutMs: 170_000 })
    const [, port] = await studio.waitForStdout(/^lyteboat studio: http:\/\/127\.0\.0\.1:(\d+)\/studio\/ \(internal sign-in\)$/mu) as unknown as [string, string]
    await studio.waitForStdout(/^lyteboat studio: agents /mu)
    origin = `http://127.0.0.1:${port}`
  })

  afterAll(async () => {
    await studio.stop()
    await scoring.fiber.dispose()
    scratch.remove()
  })

  it('lists a viewer the agent\'s judged turns newest first, and narrows them by score, stage, flag, and search', async () => {
    const viewer = await login('vera')
    const list = `flywheel/evaluations?agent=helper&${days}`

    const all = await call('GET', list, viewer)
    const low = await call('GET', `${list}&quality=low`, viewer)
    const unmatched = await call('GET', `${list}&stage=unmatched&notAnomaly=boundary_violation`, viewer)
    const clarified = await call('GET', `${list}&clarification=1&quality=high`, viewer)
    const searched = await call('GET', `${list}&search=${encodeURIComponent('question 3')}`, viewer)
    const unknown = await call('GET', `${list}&stage=nowhere`, viewer)

    expect(all).toMatchObject({ status: 200, body: { total: 3, scored: 3, nextOffset: null } })
    expect(turnsOf(all)).toEqual([3, 2, 1])
    expect(low).toMatchObject({ status: 200, body: { total: 1, mean: 1.5, rows: [{ sessionId: 's1', turn: 1, question: 'question 1', score: 1.5, verdict: 'bad', review: null }] } })
    expect(turnsOf(unmatched)).toEqual([3, 2, 1])
    expect(clarified).toMatchObject({ status: 200, body: { total: 1, rows: [{ turn: 2, flags: { clarification: true } }] } })
    expect(turnsOf(searched)).toEqual([3])
    expect(unknown).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
  })

  it('opens one turn\'s evaluation with its long text, and says the session log is gone', async () => {
    const viewer = await login('vera')

    const detail = await call('GET', 'flywheel/turn?agent=helper&session=s1&turn=1', viewer)
    const unscored = await call('GET', 'flywheel/turn?agent=helper&session=s1&turn=9', viewer)

    expect(detail).toMatchObject({
      status: 200,
      body: {
        evaluation: { sessionId: 's1', turn: 1, score: 1.5, verdict: 'bad', capabilityName: null, detail: { summary: 'The agent answered question 1.', evidence: [{ seq: 3, role: 'assistant', excerpt: 'Here is the answer.' }] } },
        question: null, reply: null, sessionMissing: true, issue: null,
      },
    })
    expect(unscored).toEqual({ status: 200, body: { evaluation: null, question: null, reply: null, sessionMissing: true, issue: null } })
  })

  it('lets an editor turn the agent\'s scoring off and on again, audited under the editor\'s account, and refuses a viewer', async () => {
    const editor = await login('eve')
    const viewer = await login('vera')

    const refused = await call('POST', 'flywheel/agents/evaluation', viewer, { agentId: 'helper', enabled: false })
    const off = await call('POST', 'flywheel/agents/evaluation', editor, { agentId: 'helper', enabled: false })
    const storedOff = (await scoring.flywheelStoreAgents.list()).map(agent => [agent.agentId, agent.enabled])
    const listedOff = await call('GET', 'flywheel/agents', viewer)
    const on = await call('POST', 'flywheel/agents/evaluation', editor, { agentId: 'helper', enabled: true })

    expect(refused).toMatchObject({ status: 403, body: { error: { code: 'forbidden' } } })
    expect(off).toMatchObject({ status: 200, body: { agentId: 'helper', evaluationEnabled: false, ready: true, monitoringPaused: false } })
    expect(storedOff).toEqual([['helper', false]])
    expect(listedOff).toMatchObject({ status: 200, body: { agents: [{ agentId: 'helper', evaluationEnabled: false }] } })
    expect(on).toMatchObject({ status: 200, body: { agentId: 'helper', evaluationEnabled: true } })
    expect((await scoring.flywheelStoreAgents.list()).map(agent => agent.enabled)).toEqual([true])
    expect(readJsonLines<Record<string, unknown>>(join(home, 'studio', 'audit.jsonl')).map(({ actor, action, agentId, enabled }) => [actor, action, agentId, enabled])).toEqual([
      ['eve', 'flywheel.scoring.set', 'helper', false], ['eve', 'flywheel.scoring.set', 'helper', true],
    ])
  })
})
