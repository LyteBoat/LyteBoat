/**
 * The model's draft of an issue's eval case: the questions that reproduce
 * the problem, and what the target turn must show, chosen from the kinds an
 * eval case can check. The model writes no context value, and an expectation
 * that names a skill or a tool the agent does not have is an invalid output.
 * @module @lyteboat/flywheel-judge/case-draft-judging
 */

import type { FlywheelJudgeCaseDraftOutcome, FlywheelJudgeCaseDraftRequest } from '@lyteboat/contracts/flywheel'
import { readFlywheelCaseDraftOutput } from './case-draft-output.ts'
import { FLYWHEEL_CASE_DRAFT_REPAIR_SYSTEM, FLYWHEEL_CASE_DRAFT_SYSTEM, layOutFlywheelCaseDraft } from './case-draft-prompt.ts'
import { callFlywheelJudgeValidated } from './validated-model-call.ts'
import type { FlywheelJudgeCalls, FlywheelJudgingCost } from './validated-model-call.ts'

/**
 * @param calls - what the service lends: the model route, the settings, and the log.
 * @param request - the issue, its turn's material, the agent's skill and tool names, and the model.
 * @param signal - aborts the model calls.
 * @returns the draft with what it cost, or why there is none; it never throws for a model's failure.
 */
export async function draftFlywheelEvalCase(calls: FlywheelJudgeCalls, request: FlywheelJudgeCaseDraftRequest, signal: AbortSignal): Promise<FlywheelJudgeCaseDraftOutcome> {
  const { material, skills, tools, model } = request
  const cost: FlywheelJudgingCost = { modelCalls: 0, usedTokens: 0, rawOutputs: [] }
  const names = { skills: new Set(skills), tools: new Set(tools), maxTurns: material.prior.length + 1 }
  const answered = await callFlywheelJudgeValidated(calls, {
    system: FLYWHEEL_CASE_DRAFT_SYSTEM,
    repairSystem: FLYWHEEL_CASE_DRAFT_REPAIR_SYSTEM,
    payload: layOutFlywheelCaseDraft(request, calls.judgeConfig),
    repairNames: { skill_names: skills, tool_names: tools },
    maxOutputTokens: calls.judgeConfig.caseDraftMaxOutputTokens,
    read: raw => readFlywheelCaseDraftOutput(raw, names),
  }, model, signal, cost)
  if (!answered.ok) return { ok: false, failure: { ...answered.failure, ...cost } }
  const { turns, expect } = answered.judged
  return { ok: true, drafting: { draft: { contextKeys: material.contextKeys, turns, expect, writtenByModel: true }, modelCalls: cost.modelCalls, usedTokens: cost.usedTokens } }
}
