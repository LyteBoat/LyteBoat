/**
 * The model's draft of an issue's eval case: the questions that reproduce
 * the problem, and what the target turn must show, chosen from the kinds an
 * eval case can check. The model writes no context value, and an expectation
 * that names a skill or a tool the agent does not have is an invalid output.
 * @module @lyteboat/flywheel-judge/case-draft-judging
 */

import type { FlywheelJudgeCaseDraftOutcome, FlywheelJudgeCaseDraftRequest } from '@lyteboat/contracts/flywheel'
import type { FlywheelJudgeCalls } from './validated-model-call.ts'

/**
 * @param calls - what the service lends: the model route, the settings, and the log.
 * @param request - the issue, its turn's material, the agent's skill and tool names, and the model.
 * @param signal - aborts the model calls.
 * @returns the draft with what it cost, or why there is none; it never throws for a model's failure.
 */
export function draftFlywheelEvalCase(calls: FlywheelJudgeCalls, request: FlywheelJudgeCaseDraftRequest, signal: AbortSignal): Promise<FlywheelJudgeCaseDraftOutcome> {
  void [calls, request, signal]
  throw new Error('not implemented')
}
