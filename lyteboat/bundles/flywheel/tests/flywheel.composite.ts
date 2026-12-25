/**
 * The flywheel composition in process (dsh-base, @lyteboat/base,
 * @lyteboat/flywheel) over the sessions a serve composition wrote, with the
 * scripted model: the scoring process finds the turns that ended since it
 * first saw the agent, judges each once, and stores the scores; a second start finds
 * nothing new and judges nothing again; `status` reads the database, `score`
 * judges one turn on request, and `db export` prints the tables' DDL; the day
 * after, the scoring process writes the day's report. A patch that sets only
 * the store's time zone still gets a database, in that zone, and a process
 * configured for another zone than the database records does not start. The
 * scoring process never writes a session log.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { LyteboatFlywheelStatus } from '@lyteboat/contracts/cli'
import { postChat } from '@lyteboat/testkit/chat-client'
import { LYTEBOAT_FLYWHEEL_BUNDLES, LYTEBOAT_SERVE_BUNDLES, bootComposition, startComposition, type CompositionRun, type PatchOptions } from '@lyteboat/testkit/composition'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'
import { findSessionLogs, waitForSessionLog } from '@lyteboat/testkit/session-log'
import { scriptedModelEnv, startScriptedModel, withTitle, type RecordedRequest, type ScriptedModel, type ScriptedReply } from '@lyteboat/testkit/scripted-model'

const AGENTS = fileURLToPath(new URL('./fixtures/agents', import.meta.url))

/** Short waits, so the worker scans and polls within milliseconds. */
const FAST_WORKER: PatchOptions = { id: 'flywheel-worker', config: { scanIntervalMs: 50, pollIntervalMs: 20, materialRetryMs: 50 } }

/** What the judge answers for a turn's prompt: every dimension 5 on `order-status`, citing the turn's last answer. */
function judging(request: RecordedRequest): string {
  const { turn } = JSON.parse(request.latestMessage) as { turn: { items: { seq: number; kind: string }[] } }
  const scored = { status: 'assessable', score: 5, reason: '答复给出了订单的位置', evidence: [turn.items.findLast(item => item.kind === 'assistant')?.seq ?? -1] }
  return JSON.stringify({
    boundary: 'in_scope',
    summary: '助手说明了订单在哪。',
    capabilities: [{ capability: 'order-status', task_resolution: scored, groundedness: scored, skill_match: scored }],
    context_loss: { detected: false, reason: null },
    clarification: { triggered: false, capability: null, gap: null },
    new_demand: { detected: false, label: null, goal: null },
    attributions: {},
    detail_requests: [],
  })
}

/** What the model writes as a day's report: it cites the first sample turn, and one the material does not hold. */
const REPORT = '## 覆盖与总体\n当日的订单查询都答上了 [Q1][Q99]。'

/** A request to write a daily report is told by its system prompt, as a judging is. */
const isReportRequest = (request: RecordedRequest): boolean => request.systemText.includes('业务洞察日报')

/** The agent answers `OK:<the message>`; the judge answers a judging, and a report when it is asked for one. */
function script(request: RecordedRequest): ScriptedReply {
  if (request.purpose === 'judge') return { text: judging(request) }
  return { text: isReportRequest(request) ? REPORT : `OK:${request.latestMessage}` }
}

describe('lyteboat flywheel (in process, scripted model)', () => {
  const scratch = createLyteboatScratch('flywheel')
  let model: ScriptedModel
  let home: string
  let workspace: string
  let sessionId: string

  const judgeRequests = (): RecordedRequest[] => model.requests.filter(request => request.purpose === 'judge')
  const flywheel = (args: readonly string[]): Promise<CompositionRun> =>
    bootComposition({ bundles: LYTEBOAT_FLYWHEEL_BUNDLES, args, cwd: workspace, home, env: scriptedModelEnv(model) })
  const status = async (): Promise<LyteboatFlywheelStatus> => JSON.parse((await flywheel(['status', '--result', 'json'])).stdout) as LyteboatFlywheelStatus

  /** What the database holds: how many agents, and how many scoring jobs done; nothing before it exists. */
  function stored(): { agents: number; doneJobs: number } {
    let database: DatabaseSync
    try {
      database = new DatabaseSync(join(home, 'db', 'lyteboat.sqlite'), { readOnly: true })
    } catch {
      // No database file yet: the scoring process has not started.
      return { agents: 0, doneJobs: 0 }
    }
    try {
      const count = (sql: string): number => Number(database.prepare(sql).get()?.['n'] ?? 0)
      return { agents: count('select count(*) as n from flywheel_agents'), doneJobs: count('select count(*) as n from flywheel_jobs where status = \'done\'') }
    } catch {
      // The tables are being created.
      return { agents: 0, doneJobs: 0 }
    } finally {
      database.close()
    }
  }

  /** Run the scoring process until it knows the agent and `doneJobs` jobs are done, then stop it. */
  async function scoreUntil(doneJobs: number): Promise<CompositionRun> {
    const running = startComposition({ bundles: LYTEBOAT_FLYWHEEL_BUNDLES, args: ['--agents', AGENTS], patches: [FAST_WORKER], cwd: workspace, home, env: scriptedModelEnv(model), timeoutMs: 100_000 })
    await running.waitForStdout(/^lyteboat flywheel: scoring desk \(deepseek-official\/deepseek-flash\)$/mu)
    await vi.waitFor(() => { expect(stored()).toEqual({ agents: 1, doneJobs }) }, { timeout: 60_000, interval: 50 })
    return running.stop()
  }

  beforeAll(async () => {
    model = await startScriptedModel(withTitle(script), { apiKey: 'mock-key' })
    ;({ home, workspace } = scratch.run('flywheel'))
  })

  /** Serve the desk agent, ask it three questions in two sessions, and stop. */
  async function serveThreeTurns(): Promise<void> {
    const serve = startComposition({
      bundles: LYTEBOAT_SERVE_BUNDLES,
      args: ['--agents', AGENTS, '--port', '0'],
      patches: [{ id: 'chat-api', config: { auth: 'none' } }],
      cwd: workspace,
      home,
      env: scriptedModelEnv(model),
      timeoutMs: 100_000,
    })
    const chat = (await serve.waitForStdout(/^lyteboat serve: (http:\/\/127\.0\.0\.1:\d+\/chat) /mu))[1] ?? ''
    const first = await postChat(chat, { agent_id: 'desk', user_id: 'u-1', message: '订单 17 到哪了' })
    sessionId = (first.body as { session_id: string }).session_id
    await postChat(chat, { agent_id: 'desk', user_id: 'u-1', session_id: sessionId, message: '那订单 18 呢' })
    await postChat(chat, { agent_id: 'desk', user_id: 'u-2', message: '订单 19 到哪了' })
    await waitForSessionLog(home, sessionId, log => log.filter(record => record['type'] === 'turn/end').length === 2)
    const served = await serve.stop()
    expect(served.code, served.stderr).toBe(0)
  }

  afterAll(async () => {
    await model.close()
    scratch.remove()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /** The rows of one table, read with a connection of the test's own. */
  function rowsOf(sql: string): Record<string, unknown>[] {
    const database = new DatabaseSync(join(home, 'db', 'lyteboat.sqlite'), { readOnly: true })
    try {
      return database.prepare(sql).all()
    } finally {
      database.close()
    }
  }

  it('reports a missing database before any scoring process ran, and creates nothing', async () => {
    const run = await flywheel(['status'])

    expect(run.code).toBe(1)
    expect(run.stdout).toContain('the database is not usable (missing)')
    expect(stored()).toEqual({ agents: 0, doneJobs: 0 })
  })

  it('scores nothing that was answered before it first saw the agent, and creates the database', async () => {
    const run = await scoreUntil(0)

    expect(run.code, run.stderr).toBe(0)
    const after = await status()
    expect(after.database).toEqual({ available: true, schemaVersion: expect.any(String) as string, timeZone: 'Asia/Shanghai' })
    expect(after.agents).toEqual([expect.objectContaining({ agentId: 'desk', enabled: true, paused: false, timeZone: 'Asia/Shanghai' })])
    // The process stopped cleanly, so it ended its heartbeat: nobody serves the agent now.
    expect(after.agents[0]).not.toHaveProperty('heartbeatAt')
    expect(after.jobs?.evaluate).toEqual({ queued: 0, running: 0, done: 0, failed: 0, cancelled: 0 })
  })

  it('judges every turn serve answered since once, stores the scores, and leaves the session logs as they were', async () => {
    await serveThreeTurns()
    const logsBefore = findSessionLogs(home).map(file => readFileSync(file))

    const run = await scoreUntil(3)

    expect(run.code, run.stderr).toBe(0)
    expect(judgeRequests()).toHaveLength(3)
    const after = await status()
    // Read from the row: `usedTokensToday` is 0 again once midnight has passed.
    expect(Number(rowsOf('select used_tokens from flywheel_agents')[0]?.['used_tokens'])).toBeGreaterThan(0)
    expect(after.jobs?.evaluate).toEqual({ queued: 0, running: 0, done: 3, failed: 0, cancelled: 0 })
    expect(findSessionLogs(home).map(file => readFileSync(file))).toEqual(logsBefore)
  })

  it('queues and judges nothing again when the scoring process starts a second time', async () => {
    const running = startComposition({ bundles: LYTEBOAT_FLYWHEEL_BUNDLES, args: ['--agents', AGENTS], patches: [FAST_WORKER], cwd: workspace, home, env: scriptedModelEnv(model), timeoutMs: 100_000 })
    await running.waitForStdout(/^lyteboat flywheel: scoring desk /mu)
    // Several scans and polls of the fast worker.
    await new Promise(resolve => setTimeout(resolve, 500))
    const run = await running.stop()

    expect(run.code, run.stderr).toBe(0)
    expect(judgeRequests()).toHaveLength(3)
    expect((await status()).jobs?.evaluate).toMatchObject({ queued: 0, done: 3 })
  })

  it('judges one turn on request with the model named on the command line, and prints the judging', async () => {
    const run = await flywheel(['--agents', AGENTS, '--model', 'deepseek-official/deepseek-pro', 'score', '--agent', 'desk', '--session', sessionId, '--turn', '2'])

    expect(run.code, run.stderr).toBe(0)
    expect(run.stdout).toContain(`lyteboat flywheel: desk ${sessionId} turn 2: good 5 (in_scope, light_only)`)
    expect(run.stdout).toContain('  scores: task_resolution 5  groundedness 5  skill_match 5')
    expect(run.stdout).toContain('  capabilities: order-status')
    expect(run.stdout).toContain('judged by deepseek-official/deepseek-pro')
    expect(run.stdout).toContain('not stored')
    const prompt = JSON.parse(judgeRequests().at(-1)?.latestMessage ?? '{}') as { prior: { question: string }[]; turn: { items: { kind: string; text?: string }[] } }
    expect(prompt.prior.map(exchange => exchange.question)).toEqual(['订单 17 到哪了'])
    expect(prompt.turn.items.filter(item => item.kind === 'user').map(item => item.text)).toEqual(['那订单 18 呢'])
    expect(judgeRequests().at(-1)?.systemText).toContain('只回答订单在哪、怎么退货')
  })

  it('answers 1 with the reason when the turn asked for does not exist', async () => {
    const run = await flywheel(['--agents', AGENTS, 'score', '--agent', 'desk', '--session', sessionId, '--turn', '9', '--result', 'json'])

    expect(run.code).toBe(1)
    expect(JSON.parse(run.stdout)).toMatchObject({ scored: false, reason: 'turn_missing' })
  })

  it('prints the DDL of its tables without a database', async () => {
    const run = await flywheel(['db', 'export'])

    expect(run.code, run.stderr).toBe(0)
    for (const table of ['flywheel_agents', 'flywheel_capabilities', 'flywheel_turn_evaluations', 'flywheel_turn_evidence', 'flywheel_jobs', 'flywheel_daily_reports']) {
      expect(run.stdout).toContain(`create table if not exists "${table}"`)
    }
  })

  it('writes the day\'s report with the scripted model once the next day has come, citing the turns it quotes', async () => {
    const day = String(rowsOf('select max(day) as day from flywheel_turn_evaluations')[0]?.['day'])
    // The three turns were asked seconds apart, and midnight may have fallen between them.
    const turnsOfDay = Number(rowsOf(`select count(*) as n from flywheel_turn_evaluations where day = '${day}'`)[0]?.['n'])
    const [dayYear = 0, dayMonth = 0, dayOfMonth = 0] = day.split('-').map(Number)
    // Noon of the next day in the store's time zone (UTC+8): the judged day is yesterday, and the report time has passed.
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true, now: Date.UTC(dayYear, dayMonth - 1, dayOfMonth + 1, 4) })
    const running = startComposition({ bundles: LYTEBOAT_FLYWHEEL_BUNDLES, args: ['--agents', AGENTS], patches: [FAST_WORKER], cwd: workspace, home, env: scriptedModelEnv(model), timeoutMs: 100_000 })
    await running.waitForStdout(/^lyteboat flywheel: scoring desk /mu)

    await vi.waitFor(() => { expect(rowsOf('select status from flywheel_daily_reports')).toEqual([{ status: 'completed' }]) }, { timeout: 60_000, interval: 50 })
    const run = await running.stop()

    expect(run.code, run.stderr).toBe(0)
    const [report] = rowsOf('select agent_id, day, revision, markdown, quotes, coverage, model, prompt_version from flywheel_daily_reports')
    expect(report).toMatchObject({ agent_id: 'desk', day, revision: 1, markdown: '## 覆盖与总体\n当日的订单查询都答上了 [Q1]。', model: 'deepseek-official/deepseek-flash', prompt_version: expect.any(String) as string })
    expect(JSON.parse(String(report?.['coverage']))).toEqual({ requestCount: turnsOfDay, evaluatedTurns: turnsOfDay, scoredTurns: turnsOfDay, unfinishedTurns: 0 })
    const quotes = JSON.parse(String(report?.['quotes'])) as { ref: string; agentId: string; sessionId: string; turn: number; evaluationId: string; evaluationRevision: number }[]
    expect(quotes).toEqual([{ agentId: 'desk', sessionId: expect.any(String) as string, turn: expect.any(Number) as number, ref: 'Q1', evaluationId: expect.any(String) as string, evaluationRevision: 1 }])
    expect(rowsOf('select session_id, turn from flywheel_turn_evaluations').map(row => `${String(row['session_id'])} ${String(row['turn'])}`)).toContain(`${quotes[0]?.sessionId ?? ''} ${String(quotes[0]?.turn)}`)
    const reportRequests = model.requests.filter(isReportRequest)
    expect(reportRequests).toHaveLength(1)
    expect(reportRequests[0]?.latestMessage).toContain(`# ${day} `)
    expect(reportRequests[0]?.latestMessage).toContain(`- 已评价轮次：${String(turnsOfDay)}`)
    expect(reportRequests[0]?.latestMessage).toContain(`| Q${String(turnsOfDay)} |`)
    expect(rowsOf('select status from flywheel_jobs where kind = \'report\'')).toEqual([{ status: 'done' }])
  })

  it('creates the database in the patched time zone when a patch sets only the store\'s time zone, and refuses to start in another', async () => {
    const other = scratch.run('flywheel-zone')
    const zoneFile = join(other.home, 'db', 'lyteboat.sqlite')
    const inKolkata: PatchOptions = { id: 'flywheel-store', config: { timeZone: 'Asia/Kolkata' } }
    const running = startComposition({ bundles: LYTEBOAT_FLYWHEEL_BUNDLES, args: ['--agents', AGENTS], patches: [FAST_WORKER, inKolkata], cwd: other.workspace, home: other.home, env: scriptedModelEnv(model), timeoutMs: 100_000 })
    await running.waitForStdout(/^lyteboat flywheel: scoring desk /mu)
    const recordedZones = (): unknown[] => {
      if (!existsSync(zoneFile)) return []
      const database = new DatabaseSync(zoneFile, { readOnly: true })
      try {
        return database.prepare('select time_zone from flywheel_agents').all().map(row => row['time_zone'])
      } catch {
        // The tables are being created.
        return []
      } finally {
        database.close()
      }
    }
    await vi.waitFor(() => { expect(recordedZones()).toEqual(['Asia/Kolkata']) }, { timeout: 60_000, interval: 50 })
    const patched = await running.stop()

    const unpatched = await bootComposition({ bundles: LYTEBOAT_FLYWHEEL_BUNDLES, args: ['--agents', AGENTS], cwd: other.workspace, home: other.home, env: scriptedModelEnv(model) })

    expect(patched.code, patched.stderr).toBe(0)
    expect(unpatched.code).toBe(1)
    expect(unpatched.stderr).toContain('the database cuts days in Asia/Kolkata, and this process is configured for Asia/Shanghai; set the flywheel store\'s `timeZone` to Asia/Kolkata')
    expect(unpatched.stdout).not.toContain('lyteboat flywheel: scoring')
  })

  it('is a usage error to run the scoring process without an agents directory', async () => {
    const run = await flywheel([])

    expect(run.code).toBe(2)
    expect(run.stderr).toContain('at least one --agents directory is required')
  })
})
