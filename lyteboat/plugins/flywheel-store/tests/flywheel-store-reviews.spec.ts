/**
 * The read side of deep reviews and what a person does with one: the list
 * with each review's summary, a review's turns in their order and under each
 * filter, cancelling a running review, and deleting one that ended.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { MINUTE_MS, MORNING, flywheelDatabaseFile, mountFlywheelStore, sampleReviewCreation, sampleReviewJudging, syncHelper } from './fixtures/flywheel-store-host.ts'
import { judgeReviewTurns } from './fixtures/judged-review-turns.ts'

const LATER = MORNING + 10 * MINUTE_MS
const NO_VERDICTS = { good: 0, fair: 0, bad: 0, uncertain: 0 }

async function hostWithHelper(): Promise<Context> {
  const ctx = await mountFlywheelStore(flywheelDatabaseFile())
  await syncHelper(ctx)
  return ctx
}

describe('flywheelStoreReviews.list', () => {
  test('lists the newest review first, a running one with its turns counted now and an ended one with its stored summary', async () => {
    const ctx = await hostWithHelper()
    const ended = (await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2], { name: 'Ended' }), MORNING)).review
    await judgeReviewTurns(ctx, [{ verdict: 'bad' }, { verdict: 'good' }])
    const running = (await ctx.flywheelStoreReviews.create(sampleReviewCreation([3, 4, 5], { name: 'Running' }), LATER)).review
    await judgeReviewTurns(ctx, [{ verdict: 'fair' }], LATER + MINUTE_MS)

    const reviews = await ctx.flywheelStoreReviews.list('helper')

    expect(reviews.map(review => [review.id, review.name, review.status])).toEqual([[running.id, 'Running', 'running'], [ended.id, 'Ended', 'completed']])
    expect(reviews[0]?.summary).toEqual({ turns: 3, judged: 1, errored: 0, verdicts: { ...NO_VERDICTS, fair: 1 }, modelCalls: 2, usedTokens: 100 })
    expect(reviews[0]).not.toHaveProperty('endedAt')
    expect(reviews[1]).toMatchObject({ endedAt: MORNING + MINUTE_MS, summary: { turns: 2, judged: 2, errored: 0, verdicts: { ...NO_VERDICTS, bad: 1, good: 1 }, modelCalls: 4, usedTokens: 200 } })
  })

  test('answers ten reviews, each with its own count, when half of them still run', async () => {
    const ctx = await hostWithHelper()
    for (let index = 0; index < 10; index++) {
      const turns = Array.from({ length: index + 1 }, (_, turn) => 100 * index + turn + 1)
      await ctx.flywheelStoreReviews.create(sampleReviewCreation(turns, { name: `Review ${String(index)}` }), MORNING + index * MINUTE_MS)
      // The first five are judged whole and end; the last five keep their turns waiting.
      if (index < 5) await judgeReviewTurns(ctx, turns.map(() => ({ verdict: 'fair' as const })), MORNING + index * MINUTE_MS)
    }

    const reviews = await ctx.flywheelStoreReviews.list('helper')

    expect(reviews.map(review => [review.name, review.status, review.summary.turns, review.summary.judged])).toEqual(
      Array.from({ length: 10 }, (_, position) => 9 - position).map(index => [`Review ${String(index)}`, index < 5 ? 'completed' : 'running', index + 1, index < 5 ? index + 1 : 0]),
    )
  })

  test('lists nothing for an agent without reviews, and none of another agent\'s', async () => {
    const ctx = await hostWithHelper()
    await syncHelper(ctx, 'other')
    await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)

    expect(await ctx.flywheelStoreReviews.list('other')).toEqual([])
  })
})

describe('flywheelStoreReviews.turns', () => {
  test('orders the turns by verdict, the worst first and the unjudged last, and within a verdict by score with the unscored first', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2, 3, 4, 5, 6, 7]), MORNING)
    await judgeReviewTurns(ctx, [
      { verdict: 'good', score: 4.6 }, { verdict: 'bad', score: 2.1 }, { verdict: 'fair', score: 3.2 }, { verdict: 'bad', score: 1 },
      { verdict: 'uncertain', score: null }, 'waiting', { verdict: 'bad', score: null },
    ])

    const turns = await ctx.flywheelStoreReviews.turns({ agentId: 'helper', reviewId: review.id })

    expect(turns.map(turn => [turn.turn, turn.verdict ?? 'unjudged', turn.score ?? null])).toEqual([
      [7, 'bad', null], [4, 'bad', 1], [2, 'bad', 2.1], [3, 'fair', 3.2], [5, 'uncertain', null], [1, 'good', 4.6], [6, 'unjudged', null],
    ])
  })

  test('narrows by verdict, by category with a person\'s correction first, by skill, and by the decision of the turns that ask for one', async () => {
    const ctx = await hostWithHelper()
    const { review, turns: created } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2, 3, 4]), MORNING)
    const claims = await judgeReviewTurns(ctx, ['waiting', { verdict: 'fair', score: 3, failureCategory: 'tool_misuse' }, { verdict: 'good', score: 4.6, failureCategory: 'other' }, { verdict: 'bad', score: 1.5 }])
    const first = claims[0]
    if (first === undefined) throw new Error('the first turn has no lease')
    await ctx.flywheelStoreReviews.recordTurn(first, { kind: 'judged', judging: sampleReviewJudging({ verdict: 'bad', score: 2 }), skill: 'orders' }, MORNING + MINUTE_MS)
    await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: created[3]?.id ?? '', state: 'confirmed', category: 'tool_misuse', actor: 'ann' }, LATER)
    await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: created[2]?.id ?? '', state: 'confirmed', actor: 'ann' }, LATER)
    const turnsOf = async (query: Partial<Parameters<Context['flywheelStoreReviews']['turns']>[0]>): Promise<number[]> =>
      (await ctx.flywheelStoreReviews.turns({ agentId: 'helper', reviewId: review.id, ...query })).map(turn => turn.turn)

    expect(await turnsOf({ verdicts: ['bad'] })).toEqual([4, 1])
    expect(await turnsOf({ verdicts: ['bad', 'good'] })).toEqual([4, 1, 3])
    expect(await turnsOf({ verdicts: [] })).toEqual([])
    expect(await turnsOf({ category: 'tool_misuse' })).toEqual([4, 2])
    expect(await turnsOf({ category: 'answer_quality' })).toEqual([1])
    expect(await turnsOf({ skill: 'orders' })).toEqual([1])
    expect(await turnsOf({ skill: 'refunds' })).toEqual([])
    // Turn 3 was judged good and a person confirmed it all the same: it is listed under that decision.
    expect(await turnsOf({ confirmState: 'confirmed' })).toEqual([4, 3])
    expect(await turnsOf({ confirmState: 'pending' })).toEqual([1, 2])
    expect(await turnsOf({ confirmState: 'rejected' })).toEqual([])
    expect(await turnsOf({ confirmState: 'not_needed' })).toEqual([])
    expect(await turnsOf({ verdicts: ['bad'], confirmState: 'pending', skill: 'orders' })).toEqual([1])
  })

  test('lists the turns without a verdict (waiting, skipped, failed) when the unjudged ones are asked for, alone or beside verdicts', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2, 3, 4, 5]), MORNING)
    const claims = await judgeReviewTurns(ctx, [{ verdict: 'bad', score: 1 }, 'waiting', 'waiting', 'waiting', { verdict: 'good', score: 4.6 }])
    const [, skipped, failed] = claims
    if (skipped === undefined || failed === undefined) throw new Error('the review has no five leases')
    await ctx.flywheelStoreReviews.recordTurn(skipped, { kind: 'skipped' }, MORNING + MINUTE_MS)
    await ctx.flywheelStoreJobs.finish(failed, { status: 'failed', now: MORNING + MINUTE_MS, durationMs: 10, usedTokens: 0, errorCode: 'invalid_output' })
    const turnsOf = async (query: Partial<Parameters<Context['flywheelStoreReviews']['turns']>[0]>): Promise<number[]> =>
      (await ctx.flywheelStoreReviews.turns({ agentId: 'helper', reviewId: review.id, ...query })).map(turn => turn.turn)

    expect(await turnsOf({ unjudged: true })).toEqual([2, 3, 4])
    expect(await turnsOf({ unjudged: true, verdicts: ['bad'] })).toEqual([1, 2, 3, 4])
    expect(await turnsOf({ unjudged: true, verdicts: [] })).toEqual([2, 3, 4])
    expect(await turnsOf({ unjudged: true, confirmState: 'pending' })).toEqual([])
  })

  test('lists a turn judged good as needing no decision until a person decides about it', async () => {
    const ctx = await hostWithHelper()
    const { review, turns: created } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2, 3, 4]), MORNING)
    await judgeReviewTurns(ctx, [{ verdict: 'good', score: 4.6 }, { verdict: 'good', score: 4.8 }, { verdict: 'fair', score: 3 }, 'waiting'])
    await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: created[1]?.id ?? '', state: 'rejected', actor: 'ann' }, LATER)
    const turnsOf = async (confirmState: NonNullable<Parameters<Context['flywheelStoreReviews']['turns']>[0]['confirmState']>): Promise<number[]> =>
      (await ctx.flywheelStoreReviews.turns({ agentId: 'helper', reviewId: review.id, confirmState })).map(turn => turn.turn)

    expect(await turnsOf('not_needed')).toEqual([1])
    expect(await turnsOf('rejected')).toEqual([2])
    expect(await turnsOf('pending')).toEqual([3])
    expect(await turnsOf('confirmed')).toEqual([])
  })

  test('answers no turn for a review of another agent', async () => {
    const ctx = await hostWithHelper()
    await syncHelper(ctx, 'other')
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)

    expect(await ctx.flywheelStoreReviews.turns({ agentId: 'other', reviewId: review.id })).toEqual([])
  })
})

describe('flywheelStoreReviews.cancel', () => {
  test('keeps the judged turn, skips the waiting ones, ends their jobs, and ends the review cancelled with its summary', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2, 3]), MORNING)
    await judgeReviewTurns(ctx, [{ verdict: 'bad' }, 'waiting'])

    const outcome = await ctx.flywheelStoreReviews.cancel('helper', review.id, LATER)

    expect(outcome).toBe('cancelled')
    expect((await ctx.flywheelStoreReviews.read('helper', review.id))?.review).toMatchObject({
      status: 'cancelled', endedAt: LATER, summary: { turns: 3, judged: 1, errored: 0, verdicts: { ...NO_VERDICTS, bad: 1 } },
    })
    const turns = await ctx.flywheelStoreReviews.turns({ agentId: 'helper', reviewId: review.id })
    expect(turns.map(turn => [turn.turn, turn.judgeStatus])).toEqual([[1, 'done'], [2, 'skipped'], [3, 'skipped']])
    expect(turns.some(turn => turn.judgeError !== undefined)).toBe(false)
    const { jobs } = await ctx.flywheelStoreJobs.list({ kinds: ['review'], limit: 10 })
    expect(jobs.map(job => [job.target.kind === 'review' ? job.target.turn : 0, job.status, job.endedAt]).toReversed()).toEqual([[1, 'done', MORNING + MINUTE_MS], [2, 'cancelled', LATER], [3, 'cancelled', LATER]])
  })

  test('refuses the write and the renewal of an attempt leased before the cancel, and leaves no job to lease', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2]), MORNING)
    const [inFlight] = await judgeReviewTurns(ctx, ['waiting'])
    if (inFlight === undefined) throw new Error('no review job was leased')
    await ctx.flywheelStoreReviews.cancel('helper', review.id, LATER)

    const renewed = await ctx.flywheelStoreJobs.renew(inFlight, LATER + 1, 120_000)
    const written = await ctx.flywheelStoreReviews.recordTurn(inFlight, { kind: 'judged', judging: sampleReviewJudging({}, 500) }, LATER + MINUTE_MS)
    const next = await ctx.flywheelStoreJobs.claim({ workerId: 'w2', now: LATER + 2 * MINUTE_MS, leaseMs: 120_000, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000 })

    expect(renewed).toBeUndefined()
    expect(written).toBe(false)
    expect(next).toBeUndefined()
    expect(await ctx.flywheelStoreIssues.read('helper', { reviewId: review.id, sessionId: 's1', turn: 1 })).toMatchObject({ judgeStatus: 'skipped' })
    expect((await ctx.flywheelStoreReviews.read('helper', review.id))?.review).toMatchObject({ status: 'cancelled', summary: { judged: 0 } })
    // What the refused attempt spent is still counted.
    expect((await ctx.flywheelStoreJobs.list({ statuses: ['cancelled'], limit: 10 })).jobs.map(job => job.usedTokens).toSorted()).toEqual([0, 500])
  })

  test('answers not running for a review that ended, and not found for another agent\'s', async () => {
    const ctx = await hostWithHelper()
    await syncHelper(ctx, 'other')
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)

    const asOther = await ctx.flywheelStoreReviews.cancel('other', review.id, LATER)
    await judgeReviewTurns(ctx, [{ verdict: 'good' }])
    const ended = await ctx.flywheelStoreReviews.cancel('helper', review.id, LATER)
    const unknown = await ctx.flywheelStoreReviews.cancel('helper', 'no-such-review', LATER)

    expect([asOther, ended, unknown]).toEqual(['not_found', 'not_running', 'not_found'])
    expect((await ctx.flywheelStoreReviews.read('helper', review.id))?.review).toMatchObject({ status: 'completed', endedAt: MORNING + MINUTE_MS })
  })
})

describe('flywheelStoreReviews.remove', () => {
  test('deletes an ended review with its open and dismissed turns, and keeps the issue a person confirmed', async () => {
    const ctx = await hostWithHelper()
    const { review, turns } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2, 3, 4]), MORNING)
    await judgeReviewTurns(ctx, [{ verdict: 'bad' }, { verdict: 'fair' }, { verdict: 'bad' }, { verdict: 'good' }])
    const [confirmed, open, dismissed, good] = turns.map(turn => turn.id)
    await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: confirmed ?? '', state: 'confirmed', actor: 'ann' }, LATER)
    await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: dismissed ?? '', state: 'rejected', actor: 'ann' }, LATER)

    const outcome = await ctx.flywheelStoreReviews.remove('helper', review.id)

    expect(outcome).toBe('removed')
    expect(await ctx.flywheelStoreReviews.read('helper', review.id)).toBeUndefined()
    expect(await ctx.flywheelStoreReviews.list('helper')).toEqual([])
    expect(await ctx.flywheelStoreIssues.read('helper', confirmed ?? '')).toMatchObject({ reviewId: review.id, status: 'confirmed', verdict: 'bad' })
    for (const gone of [open, dismissed, good]) expect(await ctx.flywheelStoreIssues.read('helper', gone ?? '')).toBeUndefined()
  })

  test('refuses a review that still runs, and answers not found for another agent\'s', async () => {
    const ctx = await hostWithHelper()
    await syncHelper(ctx, 'other')
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)

    expect(await ctx.flywheelStoreReviews.remove('helper', review.id)).toBe('running')
    expect(await ctx.flywheelStoreReviews.remove('other', review.id)).toBe('not_found')
    expect(await ctx.flywheelStoreReviews.remove('helper', 'no-such-review')).toBe('not_found')
    expect((await ctx.flywheelStoreReviews.turns({ agentId: 'helper', reviewId: review.id })).map(turn => turn.judgeStatus)).toEqual(['pending'])
  })

  test('a cancelled review is deleted with every turn it skipped', async () => {
    const ctx = await hostWithHelper()
    const { review } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2]), MORNING)
    await ctx.flywheelStoreReviews.cancel('helper', review.id, LATER)

    expect(await ctx.flywheelStoreReviews.remove('helper', review.id)).toBe('removed')
    expect(await ctx.flywheelStoreIssues.read('helper', { reviewId: review.id, sessionId: 's1', turn: 1 })).toBeUndefined()
  })
})
