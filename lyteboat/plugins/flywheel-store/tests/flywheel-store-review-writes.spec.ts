/**
 * The write path of deep reviews: how a review is created, how a `review`
 * job's attempt writes its turn, and when the review ends.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { FLYWHEEL_REVIEW_MAX_TURNS } from '@lyteboat/contracts/flywheel'
import { MINUTE_MS, MORNING, claimReviewJob, flywheelDatabaseFile, mountFlywheelStore, sampleReviewCreation, sampleReviewJudging, syncHelper } from './fixtures/flywheel-store-host.ts'

async function hostWithHelper(): Promise<Context> {
  const ctx = await mountFlywheelStore(flywheelDatabaseFile())
  await syncHelper(ctx)
  return ctx
}

describe('flywheelStoreReviews.create', () => {
  test('creates a review of three turns with three pending rows and three queued jobs', async () => {
    const ctx = await hostWithHelper()

    const { review, turns } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2, 3]), MORNING)

    expect(review).toMatchObject({ agentId: 'helper', kind: 'selected', name: 'Picked turns', status: 'running', createdBy: 'root', createdAt: MORNING, scope: { requestedTurns: 3, turnLimit: 3 } })
    expect(review.summary).toEqual({ turns: 3, judged: 0, errored: 0, verdicts: { good: 0, fair: 0, bad: 0, uncertain: 0 }, modelCalls: 0, usedTokens: 0 })
    expect(turns.map(turn => [turn.turn, turn.judgeStatus, turn.status, turn.confirmState, turn.questionExcerpt])).toEqual([
      [1, 'pending', 'open', 'pending', 'question 1'],
      [2, 'pending', 'open', 'pending', 'question 2'],
      [3, 'pending', 'open', 'pending', 'question 3'],
    ])
    const { jobs } = await ctx.flywheelStoreJobs.list({ kinds: ['review'], limit: 10 })
    expect(jobs.map(job => [job.status, job.target]).toReversed()).toEqual([1, 2, 3].map(turn => ['queued', { kind: 'review', agentId: 'helper', sessionId: 's1', turn, reviewId: review.id }]))
  })

  test('refuses a turn limit above the most turns a review holds, with nothing written', async () => {
    const ctx = await hostWithHelper()
    const creation = sampleReviewCreation([1], { scope: { requestedTurns: 1, turnLimit: FLYWHEEL_REVIEW_MAX_TURNS + 1 } })

    await expect(ctx.flywheelStoreReviews.create(creation, MORNING)).rejects.toThrow(/turn limit is at most 200/u)

    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).total).toBe(0)
  })

  test.each([
    ['has no turn', [] as number[], /at least one turn/u],
    ['names a turn twice', [1, 1], /twice/u],
    ['has more turns than a review holds', Array.from({ length: FLYWHEEL_REVIEW_MAX_TURNS + 1 }, (_, index) => index + 1), /at most 200 turns/u],
  ])('refuses a review that %s', async (_fault, turns, message) => {
    const ctx = await hostWithHelper()

    await expect(ctx.flywheelStoreReviews.create(sampleReviewCreation(turns, { scope: { requestedTurns: 1, turnLimit: 1 } }), MORNING)).rejects.toThrow(message)
  })
})

describe('flywheelStoreReviews.recordTurn', () => {
  test('writes the judgment on the turn, ends the job, and charges the agent', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2]), MORNING)
    const claim = await claimReviewJob(ctx)
    const judging = sampleReviewJudging({}, 900)

    const written = await ctx.flywheelStoreReviews.recordTurn(claim, { kind: 'judged', judging, skill: 'orders' }, MORNING + MINUTE_MS, 1500)

    expect(written).toBe(true)
    const turn = await ctx.flywheelStoreIssues.read('helper', { reviewId: review.id, sessionId: 's1', turn: 1 })
    expect(turn).toMatchObject({ judgeStatus: 'done', verdict: 'bad', score: 2.1, failureCategory: 'answer_quality', skill: 'orders', status: 'open', judgedAt: MORNING + MINUTE_MS, review: judging.review, stamp: judging.stamp })
    expect((await ctx.flywheelStoreJobs.list({ statuses: ['done'], limit: 10 })).jobs).toMatchObject([{ id: claim.job.id, usedTokens: 900, durationMs: 1500 }])
    expect((await ctx.flywheelStoreAgents.list(MORNING + MINUTE_MS))[0]?.usedTokensToday).toBe(900)
    expect(await ctx.flywheelStoreReviews.read('helper', review.id)).toMatchObject({
      review: { status: 'running', summary: { turns: 2, judged: 1, errored: 0, verdicts: { bad: 1 }, modelCalls: 2, usedTokens: 900 } },
      categories: [{ category: 'answer_quality', count: 1 }],
      skills: ['orders'],
    })
  })

  test('writes nothing but the tokens used when a later lease owns the job', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)
    const stale = await claimReviewJob(ctx)
    const current = await claimReviewJob(ctx, MORNING + 10 * MINUTE_MS)

    const written = await ctx.flywheelStoreReviews.recordTurn(stale, { kind: 'judged', judging: sampleReviewJudging({}, 700) }, MORNING + 11 * MINUTE_MS)

    expect(written).toBe(false)
    expect(current.job.id).toBe(stale.job.id)
    expect(await ctx.flywheelStoreIssues.read('helper', { reviewId: review.id, sessionId: 's1', turn: 1 })).toMatchObject({ judgeStatus: 'pending' })
    expect(await ctx.flywheelStoreReviews.read('helper', review.id)).toMatchObject({ review: { status: 'running' } })
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([{ id: stale.job.id, status: 'running', usedTokens: 700 }])
  })

  test.each([
    ['the first turn', [2, 3, 1]],
    ['the last turn', [1, 2, 3]],
    ['a turn in the middle', [1, 3, 2]],
  ])('ends the review when its last waiting turn is written, when that is %s', async (_which, order) => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2, 3]), MORNING)
    const claims = new Map([await claimReviewJob(ctx), await claimReviewJob(ctx), await claimReviewJob(ctx)].map(claim => [claim.job.target.kind === 'review' ? claim.job.target.turn : 0, claim]))
    const statuses: string[] = []

    for (const [position, turn] of order.entries()) {
      const claim = claims.get(turn)
      if (claim === undefined) throw new Error(`turn ${String(turn)} has no lease`)
      await ctx.flywheelStoreReviews.recordTurn(claim, { kind: 'judged', judging: sampleReviewJudging({ verdict: position === 0 ? 'good' : 'fair' }, 100) }, MORNING + (position + 1) * MINUTE_MS)
      statuses.push((await ctx.flywheelStoreReviews.read('helper', review.id))?.review.status ?? 'missing')
    }

    expect(statuses).toEqual(['running', 'running', 'completed'])
    expect((await ctx.flywheelStoreReviews.read('helper', review.id))?.review).toMatchObject({
      endedAt: MORNING + 3 * MINUTE_MS,
      summary: { turns: 3, judged: 3, errored: 0, verdicts: { good: 1, fair: 2, bad: 0, uncertain: 0 }, modelCalls: 6, usedTokens: 300 },
    })
  })

  test('a turn whose log is gone is skipped, and still lets the review end', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)

    await ctx.flywheelStoreReviews.recordTurn(await claimReviewJob(ctx), { kind: 'skipped' }, MORNING + MINUTE_MS)

    expect(await ctx.flywheelStoreIssues.read('helper', { reviewId: review.id, sessionId: 's1', turn: 1 })).toMatchObject({ judgeStatus: 'skipped', status: 'open' })
    expect((await ctx.flywheelStoreReviews.read('helper', review.id))?.review).toMatchObject({ status: 'completed', summary: { turns: 1, judged: 0, errored: 0 } })
  })

  test('refuses a lease that is not a review job\'s', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'helper', sessionId: 's1', turn: 1 }], MORNING)
    const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now: MORNING, leaseMs: 120_000, reserveTokens: 20_000, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000 })
    if (claim === undefined) throw new Error('nothing was claimed')

    await expect(ctx.flywheelStoreReviews.recordTurn(claim, { kind: 'skipped' }, MORNING)).rejects.toThrow(/only a review job/u)
  })
})

describe('flywheelStoreReviews.read', () => {
  test('answers nothing for a review of another agent', async () => {
    const ctx = await hostWithHelper()
    await syncHelper(ctx, 'other')
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)

    expect(await ctx.flywheelStoreReviews.read('other', review.id)).toBeUndefined()
    expect(await ctx.flywheelStoreReviews.read('helper', 'no-such-review')).toBeUndefined()
  })
})
