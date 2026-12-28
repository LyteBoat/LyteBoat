/**
 * The model's draft of an issue's eval case: the questions that reproduce
 * the problem, and what the target turn must show, chosen from the kinds an
 * eval case can check. The model writes no context value, and an expectation
 * that names a skill or a tool the agent does not have, or an earlier
 * question the model was not shown, is an invalid output. A draft is stamped
 * with the model and the prompt version that made it.
 * @module @lyteboat/flywheel-judge/case-draft-judging
 */

import { FLYWHEEL_CASE_DRAFT_PROMPT_VERSION, FLYWHEEL_RUBRIC_VERSION } from '@lyteboat/contracts/flywheel'
import type { FlywheelJudgeCaseDraftOutcome, FlywheelJudgeCaseDraftRequest, FlywheelJudgeStamp } from '@lyteboat/contracts/flywheel'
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
  const payload = layOutFlywheelCaseDraft(request, calls.judgeConfig)
  const priorQuestions = payload.prior.map(exchange => exchange.question)
  const names = { skills: new Set(skills), tools: new Set(tools), priorQuestions }
  const answered = await callFlywheelJudgeValidated(calls, {
    system: FLYWHEEL_CASE_DRAFT_SYSTEM,
    repairSystem: FLYWHEEL_CASE_DRAFT_REPAIR_SYSTEM,
    payload,
    repairNames: { skill_names: skills, tool_names: tools, prior_questions: priorQuestions },
    maxOutputTokens: calls.judgeConfig.caseDraftMaxOutputTokens,
    read: raw => readFlywheelCaseDraftOutput(raw, names),
  }, model, signal, cost)
  if (!answered.ok) return { ok: false, failure: { ...answered.failure, ...cost } }
  const { turns, expect } = answered.judged
  const stamp: FlywheelJudgeStamp = { model: `${model.provider}/${model.model}`, rubricVersion: FLYWHEEL_RUBRIC_VERSION, promptVersion: FLYWHEEL_CASE_DRAFT_PROMPT_VERSION }
  return { ok: true, drafting: { draft: { contextKeys: material.contextKeys, turns, expect, writtenByModel: true }, stamp, modelCalls: cost.modelCalls, usedTokens: cost.usedTokens } }
}
