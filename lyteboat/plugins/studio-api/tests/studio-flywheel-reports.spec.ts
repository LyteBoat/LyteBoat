/**
 * The daily report's endpoints over a real listener: a day's report with
 * where its quotes lead, the attempt after it while that one is pending or
 * failed (a failure's code for every role, its own text for an editor or an
 * admin only), whether a scoring process serves the agent, and a report
 * whose text was purged; asking for the next attempt, which needs a scoring
 * process that serves the agent and a day that has begun, queues the
 * report's job, is audited, and is refused while an attempt is pending or
 * the revision is stale; and the queries the endpoints refuse.
 */
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { StudioFlywheelReportAnswer, StudioFlywheelReportGenerateAnswer } from '@lyteboat/contracts/studio-flywheel'
import { DAY, DAY_MS, MINUTE_MS, MORNING, claimReportJob, judgedTurn, recordJudgedTurns, reportReferenceTo, studioFlywheelFixture, syncFlywheelAgent } from './studio-flywheel-fixture.ts'

const REPORT = `flywheel/reports?agent=alpha&day=${DAY}`
const COVERAGE = { requestCount: 4, evaluatedTurns: 2, scoredTurns: 2, unfinishedTurns: 0 }
const shanghaiDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
const generate = (expectedRevision: number, agentId = 'alpha', day = DAY): { agentId: string; day: string; expectedRevision: number } => ({ agentId, day, expectedRevision })

/** Say a scoring process serves `alpha` now. */
async function beat(ctx: Context, now = Date.now()): Promise<void> {
  await ctx.flywheelStoreAgents.heartbeat('alpha', { workerId: 'w1', now })
}

/** Start the day's next attempt and write it, as a scoring process does. */
async function writeReport(ctx: Context, expectedRevision: number, now: number): Promise<void> {
  await ctx.flywheelStoreReports.begin({ agentId: 'alpha', day: DAY, expectedRevision, now })
  const claim = await claimReportJob(ctx, now)
  await ctx.flywheelStoreReports.finish(claim, {
    status: 'completed', now: now + MINUTE_MS, durationMs: 1_000, usedTokens: 0,
    markdown: 'Orders went well [Q1]; one refund was slow [Q2].',
    references: [await reportReferenceTo(ctx, 1, 'Q1'), await reportReferenceTo(ctx, 2, 'Q2')],
    coverage: COVERAGE,
    stamp: { model: 'mock/judge', promptVersion: '1' },
  })
}

describe('flywheel/reports', () => {
  it('answers the completed report with each quote cut to its mark and its turn', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2)])
    await writeReport(ctx, 0, MORNING + DAY_MS)

    const answer = await get<StudioFlywheelReportAnswer>(REPORT)

    expect(answer).toEqual({
      status: 200,
      body: {
        report: {
          day: DAY, revision: 1, markdown: 'Orders went well [Q1]; one refund was slow [Q2].', outdated: false,
          references: [{ ref: 'Q1', sessionId: 's1', turn: 1 }, { ref: 'Q2', sessionId: 's1', turn: 2 }],
          coverage: COVERAGE, generatedAt: MORNING + DAY_MS + MINUTE_MS,
        },
        attempt: null,
        latestRevision: 1,
        served: false,
      },
    })
  })

  it('answers no report, no attempt, and revision 0 for a day without an attempt', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    expect(await get(REPORT)).toEqual({ status: 200, body: { report: null, attempt: null, latestRevision: 0, served: false } })
  })

  it('answers the pending attempt after the report, and the failed one with its code for a viewer and with the failure\'s own text too for an admin', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2)])
    await writeReport(ctx, 0, MORNING + DAY_MS)
    await ctx.flywheelStoreReports.begin({ agentId: 'alpha', day: DAY, expectedRevision: 1, now: MORNING + 2 * DAY_MS })

    const pending = await get<StudioFlywheelReportAnswer>(REPORT)
    await ctx.flywheelStoreReports.finish(await claimReportJob(ctx, MORNING + 2 * DAY_MS), {
      status: 'failed', now: MORNING + 2 * DAY_MS + MINUTE_MS, durationMs: 1_000, usedTokens: 0, error: 'SERVER: upstream http://10.0.0.7 answered 500', errorCode: 'provider_error',
    })
    const failed = await get<StudioFlywheelReportAnswer>(REPORT)
    const failedForAdmin = await get<StudioFlywheelReportAnswer>(REPORT, 'admin')

    expect(pending.body).toMatchObject({ report: { revision: 1 }, attempt: { revision: 2, status: 'pending' }, latestRevision: 2 })
    expect(pending.body.attempt).toEqual({ revision: 2, status: 'pending' })
    expect(failed.body).toMatchObject({ report: { revision: 1 }, latestRevision: 2 })
    expect(failed.body.attempt).toEqual({ revision: 2, status: 'failed', errorCode: 'provider_error' })
    expect(failedForAdmin.body.attempt).toEqual({ revision: 2, status: 'failed', errorCode: 'provider_error', error: 'SERVER: upstream http://10.0.0.7 answered 500' })
  })

  it('answers an attempt whose job was given up for its age as failed with the code expired', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await ctx.flywheelStoreReports.begin({ agentId: 'alpha', day: DAY, expectedRevision: 0, now: MORNING })
    await ctx.flywheelStoreJobs.abandon({ createdBefore: MORNING + 1, now: MORNING + 2 * DAY_MS })

    const { body } = await get<StudioFlywheelReportAnswer>(REPORT)

    expect(body.attempt).toEqual({ revision: 1, status: 'failed', errorCode: 'expired' })
  })

  it('says whether a scoring process serves the agent, which a pending attempt waits for', async () => {
    const { ctx, get } = await studioFlywheelFixture({ config: { flywheelWorkerStaleMs: 60_000 } })
    await syncFlywheelAgent(ctx)
    await ctx.flywheelStoreReports.begin({ agentId: 'alpha', day: DAY, expectedRevision: 0, now: MORNING })
    await beat(ctx)

    const served = await get<StudioFlywheelReportAnswer>(REPORT)
    await beat(ctx, Date.now() - 61_000)
    const stopped = await get<StudioFlywheelReportAnswer>(REPORT)

    expect(served.body).toMatchObject({ attempt: { status: 'pending' }, served: true })
    expect(stopped.body).toMatchObject({ attempt: { status: 'pending' }, served: false })
  })

  it('answers a report without text or quotes once its retention ran out', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2)])
    await writeReport(ctx, 0, MORNING + DAY_MS)
    await ctx.flywheelStore.purgeExpired(MORNING + 100 * DAY_MS, 90)

    const { body } = await get<StudioFlywheelReportAnswer>(REPORT)

    expect(body.report).toMatchObject({ day: DAY, revision: 1, markdown: null, references: [], coverage: COVERAGE })
  })

  it('refuses an unknown agent as not found and a malformed day as invalid', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    expect(await get(`flywheel/reports?agent=nobody&day=${DAY}`)).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(await get('flywheel/reports?agent=alpha&day=2026-02-30')).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(await get('flywheel/reports?agent=alpha')).toMatchObject({ status: 400 })
  })
})

describe('POST flywheel/reports/generate', () => {
  it('queues the day\'s first attempt as a report job, answers its revision, and writes it to the audit log, when a scoring process serves the agent', async () => {
    const { ctx, get, post, audit } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await beat(ctx)

    const answer = await post<StudioFlywheelReportGenerateAnswer>('flywheel/reports/generate', generate(0))
    const jobs = await ctx.flywheelStoreJobs.list({ kinds: ['report'], limit: 10 })
    const report = await get<StudioFlywheelReportAnswer>(REPORT)

    expect(answer).toEqual({ status: 200, body: { revision: 1 } })
    expect(jobs.jobs).toMatchObject([{ status: 'queued', target: { kind: 'report', agentId: 'alpha', day: DAY, revision: 1 } }])
    expect(report.body).toEqual({ report: null, attempt: { revision: 1, status: 'pending' }, latestRevision: 1, served: true })
    expect(audit().at(-1)).toMatchObject({ actor: 'root', action: 'flywheel.report.generate', agentId: 'alpha', day: DAY, revision: 1 })
  })

  it('is refused as precondition_failed, with nothing queued, when no scoring process ever served the agent or its heartbeat is stale', async () => {
    const { ctx, post } = await studioFlywheelFixture({ config: { flywheelWorkerStaleMs: 60_000 } })
    await syncFlywheelAgent(ctx)

    const never = await post<{ error: { message: string } }>('flywheel/reports/generate', generate(0))
    await beat(ctx, Date.now() - 61_000)
    const stale = await post('flywheel/reports/generate', generate(0))

    expect(never).toMatchObject({ status: 412, body: { error: { code: 'precondition_failed' } } })
    expect(never.body.error.message).toContain('no scoring process serves agent alpha')
    expect(stale).toMatchObject({ status: 412, body: { error: { code: 'precondition_failed' } } })
    expect((await ctx.flywheelStoreJobs.list({ kinds: ['report'], limit: 10 })).total).toBe(0)
  })

  it('is refused as invalid, with nothing queued or audited, for a day after the agent\'s today, and takes today', async () => {
    const { ctx, post, audit } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await beat(ctx)
    const today = shanghaiDay.format(Date.now())
    // Two days ahead stays a day after today when the test runs across the zone's midnight.
    const later = shanghaiDay.format(Date.now() + 2 * DAY_MS)

    const refused = await post<{ error: { message: string } }>('flywheel/reports/generate', generate(0, 'alpha', later))
    const queuedBefore = (await ctx.flywheelStoreJobs.list({ kinds: ['report'], limit: 10 })).total
    const taken = await post('flywheel/reports/generate', generate(0, 'alpha', today))

    expect(refused).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(refused.body.error.message).toContain(`day ${later} has not begun`)
    expect(queuedBefore).toBe(0)
    expect(taken).toEqual({ status: 200, body: { revision: 1 } })
    expect(audit().filter(line => line['action'] === 'flywheel.report.generate')).toMatchObject([{ day: today }])
  })

  it('is refused as a conflict while the attempt before it is pending, and when the expected revision is stale', async () => {
    const { ctx, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2)])
    await writeReport(ctx, 0, MORNING + DAY_MS)
    await beat(ctx)

    const stale = await post<{ error: { message: string } }>('flywheel/reports/generate', generate(0))
    const queued = await post('flywheel/reports/generate', generate(1))
    const second = await post<{ error: { message: string } }>('flywheel/reports/generate', generate(2))

    expect(stale).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
    expect(stale.body.error.message).toContain('is at revision 1, not 0')
    expect(queued).toEqual({ status: 200, body: { revision: 2 } })
    expect(second).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
    expect(second.body.error.message).toContain('still being written')
    expect((await ctx.flywheelStoreJobs.list({ kinds: ['report'], statuses: ['queued'], limit: 10 })).total).toBe(1)
  })

  it('refuses a malformed body as invalid and an unknown agent as not found', async () => {
    const { ctx, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await beat(ctx)

    const noDay = await post('flywheel/reports/generate', { agentId: 'alpha', expectedRevision: 0 })
    const noSuchDay = await post('flywheel/reports/generate', generate(0, 'alpha', '2026-02-30'))
    const negative = await post('flywheel/reports/generate', generate(-1))
    const nobody = await post('flywheel/reports/generate', generate(0, 'nobody'))

    expect([noDay.status, noSuchDay.status, negative.status]).toEqual([400, 400, 400])
    expect(noSuchDay.body).toMatchObject({ error: { code: 'invalid_request' } })
    expect(nobody).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
  })
})
