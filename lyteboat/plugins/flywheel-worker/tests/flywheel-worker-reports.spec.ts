/**
 * The flywheel worker's daily reports over the real store, judge, and turn
 * metrics: when it asks for yesterday's report, what the report it writes
 * holds, what unfinished scoring delays, which days get none, and how a
 * report's attempt ends when the model fails.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LlmError } from '@deepseek-ai/dsh-llm'
import type { FlywheelWorkerConfig } from '@lyteboat/flywheel-worker'
import { textResponse } from '@lyteboat/testkit'
import { JUDGE_MODEL, judgeAnswer, workerFixture } from './flywheel-worker-fixture.ts'

type WorkerFixture = Awaited<ReturnType<typeof workerFixture>>

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** The day the turns of these tests are asked on, and moments of the day after, in the worker's time zone. */
const ASKED_DAY = '2026-03-01'
const MORNING_OF_ASKED_DAY = Date.parse('2026-03-01T10:00:00+08:00')
const nextDayAt = (time: string): number => Date.parse(`2026-03-02T${time}+08:00`)

const REPORT_TEXT = '## 覆盖与总体\n已评价的轮次都答上了 [Q1]。'

const down = (): never => { throw new LlmError('upstream is down', 'SERVER', { status: 503 }) }

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** A clock a test can move: it runs on from wherever it is set, and timers stay real. */
function useMovableClock(now: number): void {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true, now })
}

/** Move the clock and wait until a scan that started afterwards has run every step. */
async function scannedAt(fixture: WorkerFixture, time: number): Promise<void> {
  vi.setSystemTime(time)
  await fixture.scanCompletedAfter(time)
}

/** Start the worker on the morning of the asked day and have one turn asked and judged. */
async function workerWithJudgedTurn(script: Parameters<typeof workerFixture>[0]['judge'], config: Partial<FlywheelWorkerConfig> = {}): Promise<WorkerFixture> {
  useMovableClock(MORNING_OF_ASKED_DAY)
  const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('Returns take five days.')], judge: [judgeAnswer('order-status'), ...script ?? []] }, ['desk'])
  await fixture.startWorker({ model: JUDGE_MODEL, ...config })
  await fixture.ask('s-1', 'When does order 17 ship?')
  await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => job.status)).toEqual(['done']) })
  return fixture
}

const reportJobs = async (fixture: WorkerFixture): Promise<unknown[]> =>
  (await fixture.jobs()).filter(job => job.target.kind === 'report').map(job => ({ target: job.target, status: job.status, attempts: job.attempts, ...job.errorCode === undefined ? {} : { errorCode: job.errorCode } }))

describe('the flywheel worker\'s daily reports', () => {
  it('asks for nothing before the report time, and writes yesterday\'s report with its quotes and coverage once the time has passed', async () => {
    const fixture = await workerWithJudgedTurn([textResponse(REPORT_TEXT)])

    await scannedAt(fixture, nextDayAt('00:04:00'))
    const beforeTheTime = await fixture.reportOf(ASKED_DAY)
    vi.setSystemTime(nextDayAt('00:05:00'))

    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).toBeDefined() })
    expect(beforeTheTime).toEqual({ outdated: false, latestRevision: 0 })
    const evaluation = await fixture.ctx.flywheelStore.readEvaluation({ agentId: 'desk', sessionId: 's-1', turn: 1 })
    expect(await fixture.reportOf(ASKED_DAY)).toEqual({
      report: {
        agentId: 'desk', day: ASKED_DAY, revision: 1, status: 'completed', markdown: REPORT_TEXT,
        references: [{ agentId: 'desk', sessionId: 's-1', turn: 1, ref: 'Q1', evaluationId: evaluation?.evaluationId, evaluationRevision: 1 }],
        coverage: { requestCount: 1, evaluatedTurns: 1, scoredTurns: 1, unfinishedTurns: 0 },
        stamp: { model: 'judge/judge-1', promptVersion: '1' },
        createdAt: expect.any(Number) as number, generatedAt: expect.any(Number) as number,
      },
      outdated: false,
      latestRevision: 1,
    })
    expect(await reportJobs(fixture)).toEqual([{ target: { kind: 'report', agentId: 'desk', day: ASKED_DAY, revision: 1 }, status: 'done', attempts: 1 }])
    const reportRequest = fixture.judgeModel.requests.at(-1)
    expect(reportRequest).toMatchObject({ provider: 'judge', model: 'judge-1' })
    expect(reportRequest?.messages[0]?.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining(`# ${ASKED_DAY} Desk 日报材料`) as string })
    expect(reportRequest?.messages[0]?.content[0]).toMatchObject({ text: expect.stringContaining('| Q1 | When does order 17 ship? | order-status | 4 |') as string })
  })

  it('asks for the report once and leaves it alone on the scans that follow', async () => {
    const fixture = await workerWithJudgedTurn([textResponse(REPORT_TEXT)])
    vi.setSystemTime(nextDayAt('00:05:00'))
    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).toBeDefined() })

    await scannedAt(fixture, nextDayAt('03:00:00'))
    await scannedAt(fixture, nextDayAt('07:00:00'))

    expect(await fixture.reportOf(ASKED_DAY)).toMatchObject({ report: { revision: 1 }, latestRevision: 1 })
    expect(fixture.judgeModel.requests).toHaveLength(2)
  })

  it('waits for unfinished scoring until the deadline, then writes the report and counts the unfinished turns in its coverage', async () => {
    // The second turn's judging fails and waits three days for its next try, so its job stays queued.
    const fixture = await workerWithJudgedTurn([down, textResponse(REPORT_TEXT)], { retryBaseMs: 3 * DAY, retryMaxMs: 3 * DAY })
    await fixture.ask('s-2', 'How long do returns take?')
    await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => [job.status, job.errorCode])).toEqual([['done', undefined], ['queued', 'provider_error']]) })

    await scannedAt(fixture, nextDayAt('00:05:00'))
    await scannedAt(fixture, nextDayAt('05:59:00'))
    const beforeTheDeadline = await fixture.reportOf(ASKED_DAY)
    vi.setSystemTime(nextDayAt('06:00:00'))

    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).toBeDefined() })
    expect(beforeTheDeadline.latestRevision).toBe(0)
    expect((await fixture.reportOf(ASKED_DAY)).report).toMatchObject({ status: 'completed', coverage: { requestCount: 2, evaluatedTurns: 1, scoredTurns: 1, unfinishedTurns: 1 } })
    expect((await fixture.jobs()).filter(job => job.target.kind === 'evaluate').map(job => job.status)).toEqual(['done', 'queued'])
  })

  it('does not wait for the scoring of today\'s turns, and counts none of it as yesterday\'s unfinished turns', async () => {
    // The second turn is asked after midnight; its judging fails and waits three days, so its job stays queued.
    const fixture = await workerWithJudgedTurn([down, textResponse(REPORT_TEXT)], { retryBaseMs: 3 * DAY, retryMaxMs: 3 * DAY })
    await scannedAt(fixture, nextDayAt('00:01:00'))
    await fixture.ask('s-2', 'How long do returns take?')
    await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => [job.status, job.errorCode])).toEqual([['done', undefined], ['queued', 'provider_error']]) })

    vi.setSystemTime(nextDayAt('00:05:00'))

    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).toBeDefined() })
    expect((await fixture.reportOf(ASKED_DAY)).report).toMatchObject({ status: 'completed', coverage: { requestCount: 1, evaluatedTurns: 1, scoredTurns: 1, unfinishedTurns: 0 } })
    expect((await fixture.jobs()).filter(job => job.target.kind === 'evaluate').map(job => job.status)).toEqual(['done', 'queued'])
  })

  it('counts only the day\'s own unfinished turns in a report asked for while later turns wait too', async () => {
    useMovableClock(MORNING_OF_ASKED_DAY)
    const answers = [textResponse('It ships on Monday.'), textResponse('Returns take five days.'), textResponse('It left the warehouse.')]
    // Both later turns fail their judging and wait three days: one was asked on the day, one the day after.
    const fixture = await workerFixture({ agents: answers, judge: [judgeAnswer('order-status'), down, down, textResponse(REPORT_TEXT)] }, ['desk'])
    await fixture.startWorker({ model: JUDGE_MODEL, retryBaseMs: 3 * DAY, retryMaxMs: 3 * DAY })
    const evaluateJobs = async (): Promise<unknown[]> => (await fixture.jobs()).filter(job => job.target.kind === 'evaluate').map(job => [job.status, job.errorCode])
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect(await evaluateJobs()).toEqual([['done', undefined]]) })
    await fixture.ask('s-2', 'How long do returns take?')
    await vi.waitFor(async () => { expect(await evaluateJobs()).toEqual([['done', undefined], ['queued', 'provider_error']]) })
    await scannedAt(fixture, nextDayAt('00:01:00'))
    await fixture.ask('s-3', 'Where is order 18?')
    await vi.waitFor(async () => { expect(await evaluateJobs()).toEqual([['done', undefined], ['queued', 'provider_error'], ['queued', 'provider_error']]) })

    await fixture.ctx.flywheelStoreReports.begin({ agentId: 'desk', day: ASKED_DAY, expectedRevision: 0, now: Date.now() })

    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).toBeDefined() })
    expect((await fixture.reportOf(ASKED_DAY)).report?.coverage).toEqual({ requestCount: 2, evaluatedTurns: 1, scoredTurns: 1, unfinishedTurns: 1 })
  })

  it('cuts yesterday, and the day its requests are counted over, in the time zone the store records for the agent', async () => {
    // 01:00 on 1 March in Shanghai is 22:30 on 28 February in Kolkata: a request of the day before there.
    useMovableClock(Date.parse('2026-03-01T01:00:00+08:00'))
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: [judgeAnswer('order-status'), textResponse(REPORT_TEXT)] }, ['desk'], 'Asia/Kolkata')
    fixture.recordMetric('s-early', 1)
    vi.setSystemTime(MORNING_OF_ASKED_DAY)
    await fixture.startWorker({ model: JUDGE_MODEL })
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => job.status)).toEqual(['done']) })

    // 00:10 on 2 March in Shanghai is 21:40 on 1 March in Kolkata: the day has not ended there.
    await scannedAt(fixture, nextDayAt('00:10:00'))
    const beforeTheDayEnded = await fixture.reportOf(ASKED_DAY)
    vi.setSystemTime(Date.parse('2026-03-02T00:05:00+05:30'))

    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).toBeDefined() })
    expect(beforeTheDayEnded.latestRevision).toBe(0)
    expect((await fixture.reportOf(ASKED_DAY)).report?.coverage).toEqual({ requestCount: 1, evaluatedTurns: 1, scoredTurns: 1, unfinishedTurns: 0 })
  })

  it('asks for no report of a day without a judged turn, and makes up no day before yesterday', async () => {
    const fixture = await workerWithJudgedTurn([])

    // Two days on: yesterday had no turn, and the day with one is no longer yesterday.
    await scannedAt(fixture, Date.parse('2026-03-03T00:10:00+08:00'))
    await scannedAt(fixture, Date.parse('2026-03-03T06:30:00+08:00'))

    expect(await fixture.reportOf(ASKED_DAY)).toEqual({ outdated: false, latestRevision: 0 })
    expect(await fixture.reportOf('2026-03-02')).toEqual({ outdated: false, latestRevision: 0 })
    expect(await reportJobs(fixture)).toEqual([])
    expect(fixture.judgeModel.requests).toHaveLength(1)
  })

  it('writes a report that says nothing was judged when the deadline finds the day\'s only turn still unscored', async () => {
    useMovableClock(MORNING_OF_ASKED_DAY)
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: [down] }, ['desk'])
    await fixture.startWorker({ model: JUDGE_MODEL, retryBaseMs: 3 * DAY, retryMaxMs: 3 * DAY })
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'queued', errorCode: 'provider_error' })]) })

    await scannedAt(fixture, nextDayAt('05:59:00'))
    const beforeTheDeadline = await fixture.reportOf(ASKED_DAY)
    vi.setSystemTime(nextDayAt('06:00:00'))

    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).toBeDefined() })
    expect(beforeTheDeadline.latestRevision).toBe(0)
    expect((await fixture.reportOf(ASKED_DAY)).report).toMatchObject({ markdown: expect.stringContaining('没有已评价的轮次') as string, coverage: { requestCount: 1, evaluatedTurns: 0, scoredTurns: 0, unfinishedTurns: 1 } })
    expect(fixture.judgeModel.requests).toHaveLength(1)
  })

  it('asks for no report of a day without a turn when the only unfinished scoring is of today\'s turns', async () => {
    useMovableClock(MORNING_OF_ASKED_DAY)
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: [down] }, ['desk'])
    await fixture.startWorker({ model: JUDGE_MODEL, retryBaseMs: 3 * DAY, retryMaxMs: 3 * DAY })
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'queued', errorCode: 'provider_error' })]) })

    await fixture.scanCompletedAfter(Date.now())

    expect(await fixture.reportOf('2026-02-28')).toEqual({ outdated: false, latestRevision: 0 })
    expect(await reportJobs(fixture)).toEqual([])
  })

  it('asks for no report of an agent whose scoring is paused, and asks once it is resumed', async () => {
    const fixture = await workerWithJudgedTurn([textResponse(REPORT_TEXT)])
    await fixture.ctx.flywheelStoreAgents.update('desk', { paused: true })

    await scannedAt(fixture, nextDayAt('07:00:00'))
    const whilePaused = await fixture.reportOf(ASKED_DAY)
    await fixture.ctx.flywheelStoreAgents.update('desk', { paused: false })

    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).toBeDefined() })
    expect(whilePaused.latestRevision).toBe(0)
  })

  it('asks for no second attempt when the day\'s report was already asked for by someone else', async () => {
    const fixture = await workerWithJudgedTurn([textResponse(REPORT_TEXT)])
    await fixture.ctx.flywheelStoreReports.begin({ agentId: 'desk', day: ASKED_DAY, expectedRevision: 0, now: Date.now() })
    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).toBeDefined() })

    await scannedAt(fixture, nextDayAt('00:05:00'))
    await scannedAt(fixture, nextDayAt('06:00:00'))

    expect(await fixture.reportOf(ASKED_DAY)).toMatchObject({ report: { revision: 1 }, latestRevision: 1 })
    expect(await reportJobs(fixture)).toHaveLength(1)
    expect(fixture.judgeModel.requests).toHaveLength(2)
  })

  it('writes a report anyone asked for, of any day, without waiting for the report time', async () => {
    const fixture = await workerWithJudgedTurn([textResponse('今天到目前为止没有问题 [Q1][Q4]。')])

    const start = await fixture.ctx.flywheelStoreReports.begin({ agentId: 'desk', day: ASKED_DAY, expectedRevision: 0, now: Date.now() })

    expect(start).toEqual({ ok: true, revision: 1 })
    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).toBeDefined() })
    expect((await fixture.reportOf(ASKED_DAY)).report).toMatchObject({ markdown: '今天到目前为止没有问题 [Q1]。', references: [{ ref: 'Q1', sessionId: 's-1', turn: 1 }] })
  })

  it('writes the report without a request count, and warns, when the day\'s turn metrics cannot be read', async () => {
    const fixture = await workerWithJudgedTurn([textResponse(REPORT_TEXT)])
    const warnings: string[] = []
    vi.spyOn(fixture.ctx.logger, 'warn').mockImplementation((message: unknown) => { warnings.push(String(message)) })
    // The local day starts on the UTC day before, whose file the day's requests are read from too.
    fixture.breakMetricsOf('2026-02-28')

    await fixture.ctx.flywheelStoreReports.begin({ agentId: 'desk', day: ASKED_DAY, expectedRevision: 0, now: Date.now() })

    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).toBeDefined() })
    expect((await fixture.reportOf(ASKED_DAY)).report?.coverage).toEqual({ requestCount: null, evaluatedTurns: 1, scoredTurns: 1, unfinishedTurns: 0 })
    expect(warnings.filter(warning => warning.includes('has no request count'))).toEqual([expect.stringContaining(`agent desk for ${ASKED_DAY}`)])
  })

  it('writes a report that says the day has no judged turn, without a model call, when it is asked for such a day', async () => {
    const fixture = await workerWithJudgedTurn([])

    await fixture.ctx.flywheelStoreReports.begin({ agentId: 'desk', day: '2026-02-20', expectedRevision: 0, now: Date.now() })

    await vi.waitFor(async () => { expect((await fixture.reportOf('2026-02-20')).report).toBeDefined() })
    expect((await fixture.reportOf('2026-02-20')).report).toMatchObject({ status: 'completed', markdown: expect.stringContaining('2026-02-20 没有已评价的轮次') as string, references: [], coverage: { requestCount: 0, evaluatedTurns: 0, scoredTurns: 0, unfinishedTurns: 0 } })
    expect(fixture.judgeModel.requests).toHaveLength(1)
  })
})

describe('the flywheel worker\'s daily reports: the model\'s failures', () => {
  it('ends the attempt failed with the judge\'s reason and code when the model fails in a way not worth retrying', async () => {
    const fixture = await workerWithJudgedTurn([textResponse('  ')])

    vi.setSystemTime(nextDayAt('00:05:00'))

    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).attempt?.status).toBe('failed') })
    const reading = await fixture.reportOf(ASKED_DAY)
    expect(reading).toMatchObject({ outdated: false, attempt: { revision: 1, status: 'failed', error: 'the model wrote an empty report', references: [] }, latestRevision: 1 })
    expect(reading).not.toHaveProperty('report')
    expect(await reportJobs(fixture)).toEqual([{ target: { kind: 'report', agentId: 'desk', day: ASKED_DAY, revision: 1 }, status: 'failed', attempts: 1, errorCode: 'invalid_output' }])
    expect((await fixture.agentState()).usedTokensToday).toBeGreaterThan(0)
  })

  it('tries again after a failure worth retrying, and completes the same attempt', async () => {
    const fixture = await workerWithJudgedTurn([down, textResponse(REPORT_TEXT)], { retryBaseMs: 30, retryMaxMs: 30 })

    vi.setSystemTime(nextDayAt('00:05:00'))

    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).toBeDefined() })
    expect(await fixture.reportOf(ASKED_DAY)).toMatchObject({ report: { revision: 1, status: 'completed', markdown: REPORT_TEXT }, latestRevision: 1 })
    expect(await reportJobs(fixture)).toEqual([{ target: { kind: 'report', agentId: 'desk', day: ASKED_DAY, revision: 1 }, status: 'done', attempts: 2 }])
  })

  it('keeps the attempt pending while it waits for its next try', async () => {
    const fixture = await workerWithJudgedTurn([down], { retryBaseMs: HOUR, retryMaxMs: HOUR })

    vi.setSystemTime(nextDayAt('00:05:00'))

    await vi.waitFor(async () => { expect(await reportJobs(fixture)).toEqual([expect.objectContaining({ status: 'queued', attempts: 1, errorCode: 'provider_error' })]) })
    expect((await fixture.reportOf(ASKED_DAY)).attempt).toMatchObject({ revision: 1, status: 'pending' })
  })

  it('ends the attempt failed with the last reason once it was tried as often as the attempt limit allows', async () => {
    const fixture = await workerWithJudgedTurn([down, down], { retryBaseMs: 30, retryMaxMs: 30, maxAttempts: 2 })

    vi.setSystemTime(nextDayAt('00:05:00'))

    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).attempt?.status).toBe('failed') })
    expect((await fixture.reportOf(ASKED_DAY)).attempt).toMatchObject({ revision: 1, error: 'SERVER: upstream is down' })
    expect(await reportJobs(fixture)).toEqual([{ target: { kind: 'report', agentId: 'desk', day: ASKED_DAY, revision: 1 }, status: 'failed', attempts: 2, errorCode: 'provider_error' }])
  })

  it('aborts the model call and leaves the attempt pending when a later lease owns the report\'s job', async () => {
    const fixture = await workerWithJudgedTurn(['hang'], { leaseMs: 150 })
    await fixture.ctx.flywheelStoreReports.begin({ agentId: 'desk', day: ASKED_DAY, expectedRevision: 0, now: Date.now() })
    await vi.waitFor(() => { expect(fixture.judgeModel.requests).toHaveLength(2) })

    // Another process, by whose clock the first lease has lapsed.
    const later = await fixture.ctx.flywheelStoreJobs.claim({ workerId: 'another-process', now: Date.now() + HOUR, leaseMs: DAY, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 1_000_000, kinds: ['report'] })

    expect(later?.job.attempts).toBe(2)
    await vi.waitFor(() => { expect(fixture.judgeModel.requests[1]?.signal?.aborted).toBe(true) })
    await fixture.scanCompletedAfter(Date.now())
    expect(await reportJobs(fixture)).toEqual([expect.objectContaining({ status: 'running', attempts: 2 })])
    expect((await fixture.reportOf(ASKED_DAY)).attempt).toMatchObject({ revision: 1, status: 'pending' })
  })
})

describe('the flywheel worker\'s purge of daily reports', () => {
  it('clears a report\'s text once it outlived the retention, and says how many reports it cleared', async () => {
    const fixture = await workerWithJudgedTurn([textResponse(REPORT_TEXT)], { retentionDays: 1, purgeAfter: '23:30' })
    const purges: string[] = []
    vi.spyOn(fixture.ctx.logger, 'info').mockImplementation((message: unknown) => { purges.push(String(message)) })
    vi.setSystemTime(nextDayAt('00:05:00'))
    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report?.markdown).toBe(REPORT_TEXT) })

    await scannedAt(fixture, nextDayAt('23:30:00'))
    const keptForADay = (await fixture.reportOf(ASKED_DAY)).report?.markdown
    vi.setSystemTime(Date.parse('2026-03-03T23:30:00+08:00'))

    await vi.waitFor(async () => { expect((await fixture.reportOf(ASKED_DAY)).report).not.toHaveProperty('markdown') })
    expect(keptForADay).toBe(REPORT_TEXT)
    expect((await fixture.reportOf(ASKED_DAY)).report).toMatchObject({ status: 'completed', references: [], coverage: { requestCount: 1, evaluatedTurns: 1 } })
    expect(purges.filter(line => line.includes('purged')).at(-1)).toContain('cleared 1 daily report(s)')
  })
})
