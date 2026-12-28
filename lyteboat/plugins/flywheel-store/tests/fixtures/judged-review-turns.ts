/**
 * Review turns judged as a scoring process judges them, for the specs of the
 * deep reviews' and the issue ledger's read side: each waiting `review` job
 * is leased in the order its review named its turns, and its turn written
 * through `recordTurn`.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelJobClaim, FlywheelTurnReview } from '@lyteboat/contracts/flywheel'
import { MINUTE_MS, MORNING, claimReviewJob, sampleReviewJudging } from './flywheel-store-host.ts'

/** How one turn's job ends: with this judgment, or leased and left unwritten (`waiting`). */
export type ReviewTurnEnding = Partial<FlywheelTurnReview> | 'waiting'

/**
 * Lease the next waiting `review` jobs, one per ending, and write each turn that has a judgment.
 * @param ctx - the host.
 * @param endings - how each job ends, in the order the jobs are leased.
 * @param now - when the jobs are leased and the turns written; a minute after {@link MORNING} when absent.
 * @returns the leases, in the same order.
 */
export async function judgeReviewTurns(ctx: Context, endings: readonly ReviewTurnEnding[], now = MORNING + MINUTE_MS): Promise<FlywheelJobClaim[]> {
  const claims: FlywheelJobClaim[] = []
  for (const ending of endings) {
    const claim = await claimReviewJob(ctx, now)
    claims.push(claim)
    if (ending !== 'waiting') await ctx.flywheelStoreReviews.recordTurn(claim, { kind: 'judged', judging: sampleReviewJudging(ending, 100) }, now)
  }
  return claims
}
