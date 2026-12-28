/**
 * The `flywheelStoreReports` service: which attempt may start, how an attempt
 * ends with its job, what one day's reports read as, which turns a report may
 * quote, and what a purge leaves of a report.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelDailyReportCoverage, FlywheelDailyReportReference, FlywheelDailyReportStamp, FlywheelJobClaim } from '@lyteboat/contracts/flywheel'
import type { FlywheelDailyReportEnd } from '@lyteboat/flywheel-store/reports'
import { DAY_MS, MINUTE_MS, MORNING, flywheelDatabaseFile, mountFlywheelStore, runOnFlywheelTables, sampleRecord, scoredCapability, syncHelper } from './fixtures/flywheel-store-host.ts'

const DAY = '2026-03-10'
const LEASE_MS = 120_000
const COVERAGE: FlywheelDailyReportCoverage = { requestCount: 12, evaluatedTurns: 9, scoredTurns: 8, unfinishedTurns: 1 }
const STAMP: FlywheelDailyReportStamp = { model: 'mock/judge', promptVersion: '1' }

async function hostWithHelper(): Promise<Context> {
  const ctx = await mountFlywheelStore(flywheelDatabaseFile())
  await syncHelper(ctx)
  return ctx
}

const begin = (ctx: Context, expectedRevision: number, now = MORNING): ReturnType<Context['flywheelStoreReports']['begin']> =>
  ctx.flywheelStoreReports.begin({ agentId: 'helper', day: DAY, expectedRevision, now })

async function claimReport(ctx: Context, now = MORNING): Promise<FlywheelJobClaim> {
  const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now, leaseMs: LEASE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['report'] })
  if (claim === undefined) throw new Error('no report job was claimed')
  return claim
}

const completed = (references: FlywheelDailyReportReference[] = [], now = MORNING + MINUTE_MS): FlywheelDailyReportEnd =>
  ({ status: 'completed', now, durationMs: 800, usedTokens: 4_000, markdown: 'Orders went well [Q1].', references, coverage: COVERAGE, stamp: STAMP })

const failed = (error = 'provider_error: upstream is down', now = MORNING + MINUTE_MS): FlywheelDailyReportEnd =>
  ({ status: 'failed', now, durationMs: 300, usedTokens: 150, error, errorCode: 'provider_error' })

const reportJobs = async (ctx: Context): Promise<unknown[]> =>
  (await ctx.flywheelStoreJobs.list({ kinds: ['report'], limit: 10 })).jobs.map(job => ({ target: job.target, status: job.status, usedTokens: job.usedTokens, ...job.errorCode === undefined ? {} : { errorCode: job.errorCode } }))

describe('flywheelStoreReports.begin', () => {
  test('starts the day\'s first attempt as pending and queues its report job when revision 0 is expected', async () => {
    const ctx = await hostWithHelper()

    const start = await begin(ctx, 0)

    expect(start).toEqual({ ok: true, revision: 1 })
    expect(await ctx.flywheelStoreReports.read('helper', DAY)).toEqual({
      outdated: false,
      attempt: { agentId: 'helper', day: DAY, revision: 1, status: 'pending', references: [], createdAt: MORNING },
      latestRevision: 1,
    })
    expect(await reportJobs(ctx)).toEqual([{ target: { kind: 'report', agentId: 'helper', day: DAY, revision: 1 }, status: 'queued', usedTokens: 0 }])
  })

  test('starts nothing and names the newest revision when another revision is expected than the day has', async () => {
    const ctx = await hostWithHelper()

    const beforeAny = await begin(ctx, 1)
    await begin(ctx, 0)
    await ctx.flywheelStoreReports.finish(await claimReport(ctx), completed())
    const behind = await begin(ctx, 0, MORNING + 2 * MINUTE_MS)

    expect(beforeAny).toEqual({ ok: false, reason: 'stale_revision', latestRevision: 0 })
    expect(behind).toEqual({ ok: false, reason: 'stale_revision', latestRevision: 1 })
    expect(await reportJobs(ctx)).toHaveLength(1)
  })

  test('starts nothing when the newest attempt is pending and its job still waits or runs', async () => {
    const ctx = await hostWithHelper()
    await begin(ctx, 0)

    const whileQueued = await begin(ctx, 1, MORNING + 1)
    await claimReport(ctx)
    const whileRunning = await begin(ctx, 1, MORNING + 2)

    expect(whileQueued).toEqual({ ok: false, reason: 'pending', latestRevision: 1 })
    expect(whileRunning).toEqual({ ok: false, reason: 'pending', latestRevision: 1 })
    expect(await reportJobs(ctx)).toHaveLength(1)
  })

  test('starts the next attempt when the pending attempt\'s job was given up', async () => {
    const ctx = await hostWithHelper()
    await begin(ctx, 0)
    await ctx.flywheelStoreJobs.abandon({ createdBefore: MORNING + 1, now: MORNING + 2 * DAY_MS })

    const givenUp = await ctx.flywheelStoreReports.read('helper', DAY)
    const next = await begin(ctx, 1, MORNING + 2 * DAY_MS + 1)

    expect(givenUp.attempt).toEqual({ agentId: 'helper', day: DAY, revision: 1, status: 'failed', error: expect.stringContaining('given up') as string, errorCode: 'expired', references: [], createdAt: MORNING, generatedAt: MORNING + 2 * DAY_MS })
    expect(givenUp.attempt?.error).toContain('expired')
    expect(next).toEqual({ ok: true, revision: 2 })
    expect((await ctx.flywheelStoreReports.read('helper', DAY)).attempt).toMatchObject({ revision: 2, status: 'pending' })
  })

  test('starts the next attempt when the pending attempt\'s job is no longer in the queue at all', async () => {
    const ctx = await hostWithHelper()
    await begin(ctx, 0)
    await runOnFlywheelTables(ctx, 'delete from flywheel_jobs')

    const orphaned = await ctx.flywheelStoreReports.read('helper', DAY)
    const next = await begin(ctx, 1, MORNING + 1)

    expect(orphaned.attempt).toMatchObject({ revision: 1, status: 'failed' })
    expect(orphaned.attempt).not.toHaveProperty('generatedAt')
    expect(next).toEqual({ ok: true, revision: 2 })
  })

  test('lets one of two callers that expect the same revision start the attempt, and answers the other without an exception', async () => {
    const ctx = await hostWithHelper()

    const starts = await Promise.all([begin(ctx, 0), begin(ctx, 0)])

    expect(starts.filter(start => start.ok)).toEqual([{ ok: true, revision: 1 }])
    expect(starts.filter(start => !start.ok)).toEqual([{ ok: false, reason: expect.stringMatching(/^(?:stale_revision|pending)$/u) as string, latestRevision: 1 }])
    expect(await reportJobs(ctx)).toHaveLength(1)
  })

  test('keeps each agent\'s and each day\'s revisions apart', async () => {
    const ctx = await hostWithHelper()
    await begin(ctx, 0)

    const otherDay = await ctx.flywheelStoreReports.begin({ agentId: 'helper', day: '2026-03-11', expectedRevision: 0, now: MORNING })
    const otherAgent = await ctx.flywheelStoreReports.begin({ agentId: 'other', day: DAY, expectedRevision: 0, now: MORNING })

    expect([otherDay, otherAgent]).toEqual([{ ok: true, revision: 1 }, { ok: true, revision: 1 }])
    expect(await ctx.flywheelStoreReports.read('other', '2026-03-11')).toEqual({ outdated: false, latestRevision: 0 })
  })
})

describe('flywheelStoreReports.finish', () => {
  test('stores the report with its quotes, its coverage, and what wrote it, and ends the job done when the attempt completed', async () => {
    const ctx = await hostWithHelper()
    await begin(ctx, 0)
    const reference: FlywheelDailyReportReference = { agentId: 'helper', sessionId: 's1', turn: 1, ref: 'Q1', evaluationId: 'e'.repeat(32), evaluationRevision: 1 }

    const ended = await ctx.flywheelStoreReports.finish(await claimReport(ctx), completed([reference]))

    expect(ended).toBe(true)
    expect((await ctx.flywheelStoreReports.read('helper', DAY)).report).toEqual({
      agentId: 'helper', day: DAY, revision: 1, status: 'completed', markdown: 'Orders went well [Q1].', references: [reference], coverage: COVERAGE, stamp: STAMP,
      createdAt: MORNING, generatedAt: MORNING + MINUTE_MS,
    })
    expect(await reportJobs(ctx)).toEqual([{ target: { kind: 'report', agentId: 'helper', day: DAY, revision: 1 }, status: 'done', usedTokens: 4_000 }])
    expect((await ctx.flywheelStoreAgents.list(MORNING + MINUTE_MS))[0]?.usedTokensToday).toBe(4_000)
  })

  test('stores a report no model wrote with the report prompt\'s version alone', async () => {
    const ctx = await hostWithHelper()
    await begin(ctx, 0)

    await ctx.flywheelStoreReports.finish(await claimReport(ctx), { status: 'completed', now: MORNING + MINUTE_MS, durationMs: 1, usedTokens: 0, markdown: 'Nothing was judged.', references: [], coverage: COVERAGE, stamp: { promptVersion: '1' } })

    expect((await ctx.flywheelStoreReports.read('helper', DAY)).report?.stamp).toEqual({ promptVersion: '1' })
  })

  test('keeps the reason, cut to what its column holds, and ends the job failed with the code when the attempt failed', async () => {
    const ctx = await hostWithHelper()
    await begin(ctx, 0)

    const ended = await ctx.flywheelStoreReports.finish(await claimReport(ctx), failed(`${'x'.repeat(1023)}\u{1F600}tail`))

    expect(ended).toBe(true)
    const reading = await ctx.flywheelStoreReports.read('helper', DAY)
    expect(reading).toMatchObject({ outdated: false, attempt: { revision: 1, status: 'failed', errorCode: 'provider_error', references: [], generatedAt: MORNING + MINUTE_MS }, latestRevision: 1 })
    expect(reading).not.toHaveProperty('report')
    expect(reading.attempt?.error).toBe(`${'x'.repeat(1023)}\u{1F600}`)
    expect(await reportJobs(ctx)).toEqual([{ target: { kind: 'report', agentId: 'helper', day: DAY, revision: 1 }, status: 'failed', usedTokens: 150, errorCode: 'provider_error' }])
  })

  test('leaves the attempt as it is and still counts the tokens when a later lease owns the job', async () => {
    const ctx = await hostWithHelper()
    await begin(ctx, 0)
    const lapsed = await claimReport(ctx)
    const later = await claimReport(ctx, MORNING + LEASE_MS + 1)

    const refused = await ctx.flywheelStoreReports.finish(lapsed, completed([], MORNING + LEASE_MS + 2))

    expect(refused).toBe(false)
    expect((await ctx.flywheelStoreReports.read('helper', DAY)).attempt).toMatchObject({ revision: 1, status: 'pending' })
    expect(await reportJobs(ctx)).toMatchObject([{ status: 'running', usedTokens: 4_000 }])
    expect(await ctx.flywheelStoreReports.finish(later, failed('invalid_output: the model wrote nothing', MORNING + LEASE_MS + 3))).toBe(true)
    expect(await reportJobs(ctx)).toMatchObject([{ status: 'failed', usedTokens: 4_150 }])
  })

  test('refuses the lease of a job that is not a report job', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'helper', sessionId: 's1', turn: 1 }], MORNING)
    const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now: MORNING, leaseMs: LEASE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000 })
    if (claim === undefined) throw new Error('nothing was claimed')

    await expect(ctx.flywheelStoreReports.finish(claim, completed())).rejects.toThrow('only a report job ends a daily report')
  })
})

describe('flywheelStoreReports.read', () => {
  test('answers the newest completed report and the failed attempt after it, and only the report once a later attempt completed', async () => {
    const ctx = await hostWithHelper()
    await begin(ctx, 0)
    await ctx.flywheelStoreReports.finish(await claimReport(ctx), completed())
    await begin(ctx, 1, MORNING + 2 * MINUTE_MS)
    await ctx.flywheelStoreReports.finish(await claimReport(ctx, MORNING + 2 * MINUTE_MS), failed('rate_limited: slow down', MORNING + 3 * MINUTE_MS))

    const afterFailure = await ctx.flywheelStoreReports.read('helper', DAY)
    await begin(ctx, 2, MORNING + 4 * MINUTE_MS)
    await ctx.flywheelStoreReports.finish(await claimReport(ctx, MORNING + 4 * MINUTE_MS), completed([], MORNING + 5 * MINUTE_MS))
    const afterRetry = await ctx.flywheelStoreReports.read('helper', DAY)

    expect(afterFailure).toMatchObject({
      report: { revision: 1, status: 'completed', markdown: 'Orders went well [Q1].' },
      attempt: { revision: 2, status: 'failed', error: 'rate_limited: slow down' },
      latestRevision: 2,
    })
    expect(afterRetry).toMatchObject({ report: { revision: 3, generatedAt: MORNING + 5 * MINUTE_MS }, latestRevision: 3 })
    expect(afterRetry).not.toHaveProperty('attempt')
  })

  test('says the report is outdated once a turn it quotes was judged again', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1), { now: MORNING })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(2), { now: MORNING })
    const [quoted] = await ctx.flywheelStoreReports.samples('helper', DAY, 1)
    if (quoted === undefined) throw new Error('the day has no sample')
    const { agentId, sessionId, turn, ref, evaluationId, evaluationRevision } = quoted
    await begin(ctx, 0)
    await ctx.flywheelStoreReports.finish(await claimReport(ctx), completed([{ agentId, sessionId, turn, ref, evaluationId, evaluationRevision }]))

    const asWritten = await ctx.flywheelStoreReports.read('helper', DAY)
    await ctx.flywheelStore.recordEvaluation(sampleRecord(turn === 1 ? 2 : 1), { now: MORNING + 2 * MINUTE_MS })
    const otherTurnJudgedAgain = await ctx.flywheelStoreReports.read('helper', DAY)
    await ctx.flywheelStore.recordEvaluation(sampleRecord(turn), { now: MORNING + 3 * MINUTE_MS })
    const quotedTurnJudgedAgain = await ctx.flywheelStoreReports.read('helper', DAY)

    expect([asWritten.outdated, otherTurnJudgedAgain.outdated, quotedTurnJudgedAgain.outdated]).toEqual([false, false, true])
  })

  test('answers a report without text or quotes, with its coverage and never outdated, once a purge cleared it', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1), { now: MORNING })
    const [quoted] = await ctx.flywheelStoreReports.samples('helper', DAY, 1)
    if (quoted === undefined) throw new Error('the day has no sample')
    await begin(ctx, 0)
    await ctx.flywheelStoreReports.finish(await claimReport(ctx), completed([{ agentId: 'helper', sessionId: 's1', turn: 1, ref: 'Q1', evaluationId: quoted.evaluationId, evaluationRevision: 1 }]))
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1), { now: MORNING + 2 * MINUTE_MS })

    const tooEarly = await ctx.flywheelStore.purgeExpired(MORNING + 90 * DAY_MS, 90)
    const purged = await ctx.flywheelStore.purgeExpired(MORNING + 91 * DAY_MS, 90)
    const again = await ctx.flywheelStore.purgeExpired(MORNING + 92 * DAY_MS, 90)

    expect([tooEarly.reports, purged.reports, again.reports]).toEqual([0, 1, 0])
    expect(await ctx.flywheelStoreReports.read('helper', DAY)).toEqual({
      report: { agentId: 'helper', day: DAY, revision: 1, status: 'completed', references: [], coverage: COVERAGE, stamp: STAMP, createdAt: MORNING, generatedAt: MORNING + MINUTE_MS },
      outdated: false,
      latestRevision: 1,
    })
  })

  test('answers no report and revision 0 for a day without attempts', async () => {
    const ctx = await hostWithHelper()

    expect(await ctx.flywheelStoreReports.read('helper', DAY)).toEqual({ outdated: false, latestRevision: 0 })
  })
})

describe('flywheelStoreReports.samples', () => {
  test('orders the day\'s turns by what they tell and marks them Q1 onward', async () => {
    const ctx = await hostWithHelper()
    const store = ctx.flywheelStore
    await store.recordEvaluation(sampleRecord(1, { capabilities: [scoredCapability('Order lookup')], summary: 'Found the order.' }), { now: MORNING })
    await store.recordEvaluation(sampleRecord(2, { score: 1.2, verdict: 'bad', attributions: [{ category: 'tool_error', explanation: 'the lookup failed' }] }), { now: MORNING })
    await store.recordEvaluation(sampleRecord(3, { score: null, verdict: 'uncertain', dimensionScores: {} }), { now: MORNING })
    await store.recordEvaluation(sampleRecord(4, { newDemand: { label: 'Gift wrapping', goal: 'Wrap an order as a gift.' } }), { now: MORNING })
    await store.recordEvaluation(sampleRecord(5, { clarification: { capability: 'Refunds', gap: 'which order' } }), { now: MORNING })
    await store.recordEvaluation(sampleRecord(6, { contextLoss: 'forgot the order named before' }), { now: MORNING })
    await store.recordEvaluation(sampleRecord(7, { score: 1.2, verdict: 'bad' }), { now: MORNING + MINUTE_MS })

    const samples = await ctx.flywheelStoreReports.samples('helper', DAY, 10)

    expect(samples.map(sample => [sample.ref, sample.turn])).toEqual([['Q1', 6], ['Q2', 5], ['Q3', 4], ['Q4', 3], ['Q5', 7], ['Q6', 2], ['Q7', 1]])
    expect(samples[0]).toEqual({
      agentId: 'helper', sessionId: 's1', turn: 6, ref: 'Q1', evaluationId: expect.stringMatching(/^[0-9a-f]{32}$/u) as string, evaluationRevision: 1,
      questionExcerpt: 'question 6', summary: 'The agent answered the question.', score: 4.6, verdict: 'good', boundary: 'in_scope',
      contextLost: true, clarification: false, attributions: [],
    })
    expect(samples[2]).toMatchObject({ newDemand: 'Gift wrapping', clarification: false })
    expect(samples[1]).toMatchObject({ clarification: true })
    expect(samples[5]).toMatchObject({ score: 1.2, attributions: ['tool_error'] })
    expect(samples[6]).toMatchObject({ capabilityName: 'Order lookup', summary: 'Found the order.' })
  })

  test('answers at most the limit, the most telling first, and nothing for a limit of 0', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1), { now: MORNING })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(2, { contextLoss: 'forgot the order' }), { now: MORNING })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(3, { score: 0.5, verdict: 'bad' }), { now: MORNING })

    expect((await ctx.flywheelStoreReports.samples('helper', DAY, 2)).map(sample => [sample.ref, sample.turn])).toEqual([['Q1', 2], ['Q2', 3]])
    expect(await ctx.flywheelStoreReports.samples('helper', DAY, 0)).toEqual([])
  })

  test('leaves out another day\'s turns, another agent\'s, and a turn whose long text was purged', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1), { now: MORNING })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(2, {}, { askedAt: MORNING + DAY_MS }), { now: MORNING + DAY_MS })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(3, {}, { agentId: 'other' }), { now: MORNING })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(4), { now: MORNING })
    await runOnFlywheelTables(ctx, 'delete from flywheel_turn_evidence where evaluation_id in (select id from flywheel_turn_evaluations where agent_id = \'helper\' and turn = 4)')

    expect((await ctx.flywheelStoreReports.samples('helper', DAY, 10)).map(sample => sample.turn)).toEqual([1])
    expect(await ctx.flywheelStoreReports.samples('helper', '2026-03-09', 10)).toEqual([])
  })

  test('names a merged candidate\'s demand by what it was merged into', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1, { newDemand: { label: 'Gift wrapping', goal: 'Wrap an order as a gift.' } }), { now: MORNING })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(2, { newDemand: { label: 'Gift options', goal: 'Choose a gift option.' } }), { now: MORNING + 1 })
    const candidates = (await ctx.flywheelStoreAgents.capabilities('helper')).filter(capability => capability.kind === 'candidate')
    const idOf = (name: string): string => candidates.find(candidate => candidate.name === name)?.capabilityId ?? ''

    await ctx.flywheelStoreAgents.mergeDemand('helper', { sourceCapabilityId: idOf('Gift wrapping'), targetCapabilityId: idOf('Gift options'), now: MORNING + MINUTE_MS })

    expect((await ctx.flywheelStoreReports.samples('helper', DAY, 10)).map(sample => [sample.turn, sample.newDemand])).toEqual([[2, 'Gift options'], [1, 'Gift options']])
  })
})
