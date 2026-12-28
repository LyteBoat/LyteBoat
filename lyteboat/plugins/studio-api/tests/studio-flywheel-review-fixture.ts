/**
 * What the specs of the deep review's and the issue ledger's endpoints share
 * beside the flywheel fixture: a scoring process's heartbeat, and review
 * turns judged as a scoring process judges them, through the store's
 * services.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelReviewJudging, FlywheelTurnReview } from '@lyteboat/contracts/flywheel'

/** Say a scoring process serves an agent now. */
export async function serveFlywheelAgent(ctx: Context, agentId = 'alpha'): Promise<void> {
  await ctx.flywheelStoreAgents.heartbeat(agentId, { workerId: 'w1', now: Date.now() })
}

/**
 * @param review - what differs from a `bad` verdict on an answer that did not resolve the question.
 * @returns a deep review's judging of one turn.
 */
function reviewJudging(review: Partial<FlywheelTurnReview>): FlywheelReviewJudging {
  return {
    review: {
      route: 'quality',
      verdict: 'bad',
      score: 2.1,
      dimensions: [{ dimension: 'task_resolution', score: 2, rationale: 'The question stayed open.', evidence: ['Here is the answer.'] }],
      failureCategory: 'answer_quality',
      summary: 'The agent answered another question.',
      nextTurnSignal: 'absent',
      reusedEvaluation: false,
      ...review,
    },
    stamp: { model: 'mock/judge', rubricVersion: '1', promptVersion: '1' },
    modelCalls: 2,
    usedTokens: 100,
    rawOutputs: ['{"skill_compliance":"unknown"}'],
  }
}

/**
 * Lease the next waiting `review` jobs, one per judgment, in the order their reviews named their turns, and write each turn.
 * @param ctx - a host with the store.
 * @param reviews - what each judgment differs in from the sample; `waiting` leases the job and writes nothing.
 */
export async function judgeReviewTurns(ctx: Context, reviews: readonly (Partial<FlywheelTurnReview> | 'waiting')[]): Promise<void> {
  for (const review of reviews) {
    const now = Date.now() + 1_000
    const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now, leaseMs: 120_000, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['review'] })
    if (claim === undefined) throw new Error('no review job is queued')
    if (review !== 'waiting') await ctx.flywheelStoreReviews.recordTurn(claim, { kind: 'judged', judging: reviewJudging(review) }, now)
  }
}

/**
 * Review turns of session `s1` of `alpha` and judge them, as the endpoints and a scoring process would.
 * @param ctx - a host with the store, on which the turns were scored.
 * @param reviews - the judgment of turn 1 onward, as {@link judgeReviewTurns} takes them.
 * @returns the review's id, and its turns' ids by turn number.
 */
export async function reviewJudgedTurns(ctx: Context, reviews: readonly (Partial<FlywheelTurnReview> | 'waiting')[]): Promise<{ reviewId: string; ids: Map<number, string> }> {
  const { review, turns } = await ctx.flywheelStoreReviews.create({
    agentId: 'alpha',
    kind: 'selected',
    name: 'Picked turns',
    scope: { requestedTurns: reviews.length, turnLimit: reviews.length },
    createdBy: 'root',
    turns: reviews.map((_, index) => ({ sessionId: 's1', turn: index + 1, askedAt: Date.now() - 60_000 * (reviews.length - index), userId: 'u1', questionExcerpt: `question ${String(index + 1)}` })),
  }, Date.now())
  await judgeReviewTurns(ctx, reviews)
  return { reviewId: review.id, ids: new Map(turns.map(turn => [turn.turn, turn.id])) }
}
