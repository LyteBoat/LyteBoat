/**
 * What a deep review's turn becomes when its `review` job ends without a
 * judgment: the job failed, was cancelled, or waited too long.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelJobTarget } from '@lyteboat/contracts/flywheel'
import { FLYWHEEL_TABLES_OWNER, flywheelMigrations } from '../src/flywheel-migrations.ts'
import { markFlywheelReviewJobEnded } from '../src/review-job-ends.ts'
import type { FlywheelTables } from '../src/flywheel-tables.ts'
import { DAY_MS, MINUTE_MS, MORNING, claimReviewJob, flywheelDatabaseFile, mountFlywheelStore, runOnFlywheelTables, sampleReviewCreation, sampleReviewJudging, syncHelper } from './fixtures/flywheel-store-host.ts'

async function hostWithHelper(): Promise<Context> {
  const ctx = await mountFlywheelStore(flywheelDatabaseFile())
  await syncHelper(ctx)
  return ctx
}

const turnOf = (ctx: Context, reviewId: string, turn: number) => ctx.flywheelStoreIssues.read('helper', { reviewId, sessionId: 's1', turn })

describe('flywheelStoreJobs.finish', () => {
  test('makes the turn of a failed review job an error turn with the job\'s code, and ends the review when it was the last waiting turn', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)
    const claim = await claimReviewJob(ctx)

    const ended = await ctx.flywheelStoreJobs.finish(claim, { status: 'failed', now: MORNING + MINUTE_MS, durationMs: 40, usedTokens: 300, errorCode: 'invalid_output' })

    expect(ended).toBe(true)
    const turn = await turnOf(ctx, review.id, 1)
    expect(turn).toMatchObject({ judgeStatus: 'error', judgeError: { code: 'invalid_output' }, status: 'open', confirmState: 'pending' })
    expect(turn?.judgeError?.message).toContain('invalid_output')
    expect(turn?.judgeError?.message).not.toContain('\n')
    expect(turn?.verdict).toBeUndefined()
    expect(await ctx.flywheelStoreReviews.read('helper', review.id)).toMatchObject({
      review: { status: 'completed', endedAt: MORNING + MINUTE_MS, summary: { turns: 1, judged: 0, errored: 1 } },
    })
  })

  test('leaves the review running while another turn of it still waits', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2]), MORNING)
    const claim = await claimReviewJob(ctx)

    await ctx.flywheelStoreJobs.finish(claim, { status: 'failed', now: MORNING + MINUTE_MS, durationMs: 40, usedTokens: 0, errorCode: 'attempts_exhausted' })

    expect(await turnOf(ctx, review.id, 1)).toMatchObject({ judgeStatus: 'error', judgeError: { code: 'attempts_exhausted' } })
    expect(await turnOf(ctx, review.id, 2)).toMatchObject({ judgeStatus: 'pending' })
    expect(await ctx.flywheelStoreReviews.read('helper', review.id)).toMatchObject({ review: { status: 'running', summary: { turns: 2, errored: 1 } } })
  })

  test('marks the turn of a review job that ended cancelled without a code as ended by its job', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)
    const claim = await claimReviewJob(ctx)

    await ctx.flywheelStoreJobs.finish(claim, { status: 'cancelled', now: MORNING + MINUTE_MS, durationMs: 40, usedTokens: 0 })

    expect(await turnOf(ctx, review.id, 1)).toMatchObject({ judgeStatus: 'error', judgeError: { code: 'job_ended' } })
  })

  test('writes nothing on the turn when a later lease owns the job', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)
    const stale = await claimReviewJob(ctx)
    await claimReviewJob(ctx, MORNING + 10 * MINUTE_MS)

    const ended = await ctx.flywheelStoreJobs.finish(stale, { status: 'failed', now: MORNING + 11 * MINUTE_MS, durationMs: 40, usedTokens: 0, errorCode: 'provider_error' })

    expect(ended).toBe(false)
    expect(await turnOf(ctx, review.id, 1)).toMatchObject({ judgeStatus: 'pending' })
    expect(await ctx.flywheelStoreReviews.read('helper', review.id)).toMatchObject({ review: { status: 'running' } })
  })
})

describe('flywheelStoreJobs.defer', () => {
  test('leaves the turn of a review job put back in the queue waiting', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)
    const claim = await claimReviewJob(ctx)

    await ctx.flywheelStoreJobs.defer(claim, { now: MORNING + MINUTE_MS, runAfter: MORNING + 2 * MINUTE_MS, usedTokens: 200, errorCode: 'rate_limited', countsAsAttempt: true })

    const turn = await turnOf(ctx, review.id, 1)
    expect(turn).toMatchObject({ judgeStatus: 'pending' })
    expect(turn?.judgeError).toBeUndefined()
    expect(await ctx.flywheelStoreReviews.read('helper', review.id)).toMatchObject({ review: { status: 'running' } })
  })
})

describe('flywheelStoreJobs.abandon', () => {
  test('makes the waiting turns of review jobs given up for their age error turns, keeps the judged one, and ends the review', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2, 3]), MORNING)
    await ctx.flywheelStoreReviews.recordTurn(await claimReviewJob(ctx), { kind: 'judged', judging: sampleReviewJudging() }, MORNING + MINUTE_MS)
    const later = MORNING + 3 * DAY_MS

    const abandoned = await ctx.flywheelStoreJobs.abandon({ createdBefore: later - 2 * DAY_MS, now: later })

    expect(abandoned).toBe(2)
    expect(await turnOf(ctx, review.id, 1)).toMatchObject({ judgeStatus: 'done', verdict: 'bad' })
    expect(await turnOf(ctx, review.id, 2)).toMatchObject({ judgeStatus: 'error', judgeError: { code: 'expired' } })
    expect(await turnOf(ctx, review.id, 3)).toMatchObject({ judgeStatus: 'error', judgeError: { code: 'expired' } })
    expect(await ctx.flywheelStoreReviews.read('helper', review.id)).toMatchObject({
      review: { status: 'completed', endedAt: later, summary: { turns: 3, judged: 1, errored: 2, verdicts: { bad: 1 } } },
    })
  })

  test('ends a review whose last turn was written by a process that stopped before it ended the review', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)
    await ctx.flywheelStoreReviews.recordTurn(await claimReviewJob(ctx), { kind: 'judged', judging: sampleReviewJudging({}, 700) }, MORNING + MINUTE_MS)
    // What the turn's write leaves when the process stops before the review's end is written.
    await runOnFlywheelTables(ctx, `update flywheel_reviews set status = 'running', summary = null, ended_at = null where id = '${review.id}'`)
    expect(await ctx.flywheelStoreReviews.read('helper', review.id)).toMatchObject({ review: { status: 'running' } })

    const abandoned = await ctx.flywheelStoreJobs.abandon({ createdBefore: MORNING - DAY_MS, now: MORNING + 2 * MINUTE_MS })

    expect(abandoned).toBe(0)
    expect(await ctx.flywheelStoreReviews.read('helper', review.id)).toMatchObject({
      review: { status: 'completed', endedAt: MORNING + 2 * MINUTE_MS, summary: { turns: 1, judged: 1, errored: 0, verdicts: { bad: 1 }, modelCalls: 2, usedTokens: 700 } },
    })
    expect(await ctx.flywheelStoreReviews.remove('helper', review.id)).toBe('removed')
  })

  test('leaves a running review with a waiting turn, and a review a person cancelled, as they are', async () => {
    const ctx = await hostWithHelper()
    const waiting = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2]), MORNING)
    await ctx.flywheelStoreReviews.recordTurn(await claimReviewJob(ctx), { kind: 'judged', judging: sampleReviewJudging() }, MORNING + MINUTE_MS)
    const stopped = await ctx.flywheelStoreReviews.create(sampleReviewCreation([3]), MORNING)
    await ctx.flywheelStoreReviews.cancel('helper', stopped.review.id, MORNING + MINUTE_MS)

    await ctx.flywheelStoreJobs.abandon({ createdBefore: MORNING - DAY_MS, now: MORNING + 2 * MINUTE_MS })

    expect(await ctx.flywheelStoreReviews.read('helper', waiting.review.id)).toMatchObject({ review: { status: 'running', summary: { turns: 2, judged: 1 } } })
    expect(await ctx.flywheelStoreReviews.read('helper', stopped.review.id)).toMatchObject({ review: { status: 'cancelled', endedAt: MORNING + MINUTE_MS } })
  })
})

describe('markFlywheelReviewJobEnded', () => {
  test('leaves a turn that is no longer waiting as it is', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2]), MORNING)
    await ctx.flywheelStoreReviews.recordTurn(await claimReviewJob(ctx), { kind: 'judged', judging: sampleReviewJudging() }, MORNING + MINUTE_MS)
    await ctx.flywheelStoreReviews.recordTurn(await claimReviewJob(ctx), { kind: 'skipped' }, MORNING + MINUTE_MS)
    const opened = await ctx.datasourceSql.open<FlywheelTables>({ name: FLYWHEEL_TABLES_OWNER, migrations: flywheelMigrations, mode: 'existing' })
    if (opened.state !== 'ready') throw new Error(`the flywheel's tables are ${opened.state}`)
    const target = (turn: number): Extract<FlywheelJobTarget, { kind: 'review' }> => ({ kind: 'review', agentId: 'helper', sessionId: 's1', turn, reviewId: review.id })

    await markFlywheelReviewJobEnded(opened.db, target(1), 'job_ended', MORNING + 2 * MINUTE_MS)
    await markFlywheelReviewJobEnded(opened.db, target(2), 'job_ended', MORNING + 2 * MINUTE_MS)

    const judged = await turnOf(ctx, review.id, 1)
    expect(judged).toMatchObject({ judgeStatus: 'done', verdict: 'bad' })
    expect(judged?.judgeError).toBeUndefined()
    const skipped = await turnOf(ctx, review.id, 2)
    expect(skipped).toMatchObject({ judgeStatus: 'skipped' })
    expect(skipped?.judgeError).toBeUndefined()
  })

  test('refuses an error code longer than its column holds', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)
    const claim = await claimReviewJob(ctx)

    await expect(ctx.flywheelStoreJobs.finish(claim, { status: 'failed', now: MORNING + MINUTE_MS, durationMs: 40, usedTokens: 0, errorCode: 'x'.repeat(65) })).rejects.toThrow(/at most 64 characters/u)

    expect(await turnOf(ctx, review.id, 1)).toMatchObject({ judgeStatus: 'pending' })
  })
})
