/**
 * A deep review of one turn: the turn is judged on the question and the
 * answer alone (its stored automatic evaluation, when it has one), against
 * the active skill's own text, and by the user's next message; the three
 * judgments make one verdict under the shared rubric. A turn the admission
 * turned away is judged on whether that was right, and one that failed to run
 * is `bad` without a model call.
 * @module @lyteboat/flywheel-judge/review-judging
 */

import type { FlywheelJudgeOutcome, FlywheelJudgeReviewOutcome, FlywheelJudgeReviewRequest, FlywheelJudgeTurnRequest } from '@lyteboat/contracts/flywheel'
import type { FlywheelJudgeCalls } from './validated-model-call.ts'

/**
 * @param calls - what the service lends: the model route, the settings, the log, and automatic scoring for a turn without a stored evaluation.
 * @param request - the turn's material, the skill's text, the stored evaluation, and the model.
 * @param signal - aborts the model calls.
 * @returns the judging, or why there is none; it never throws for a model's failure.
 */
export function judgeFlywheelReview(
  calls: FlywheelJudgeCalls & { evaluateTurn(request: FlywheelJudgeTurnRequest, signal: AbortSignal): Promise<FlywheelJudgeOutcome> },
  request: FlywheelJudgeReviewRequest,
  signal: AbortSignal,
): Promise<FlywheelJudgeReviewOutcome> {
  void [calls, request, signal]
  throw new Error('not implemented')
}
