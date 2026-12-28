/**
 * A model call of the judge whose output must pass validation: an output
 * that is refused goes back to the model with the errors quoted, as many
 * rounds as configured, and every round's cost is added to the judging's.
 * Turn scoring, the deep review, and the eval case draft all call the model
 * this way.
 * @module @lyteboat/flywheel-judge/validated-model-call
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm'
import type { FlywheelJudgeFailure, FlywheelJudgeModel } from '@lyteboat/contracts/flywheel'
import type { FlywheelJudgeConfig } from './flywheel-judge-config.ts'
import { callFlywheelJudgeModel } from './judge-model-call.ts'
import type { FlywheelJudgeOutputReading } from './judge-output.ts'

/** The most characters of a failure's message. */
export const FLYWHEEL_JUDGE_FAILURE_MESSAGE_MAX_CHARS = 1_500

/** What the service lends a judging: the model route, the judge's settings, and its log. */
export interface FlywheelJudgeCalls {
  llm: Context['llm']
  judgeConfig: FlywheelJudgeConfig
  logger: Context['logger']
}

/** What the calls of one judging cost so far; every call adds to it, failed ones included. */
export type FlywheelJudgingCost = { modelCalls: number; usedTokens: number; rawOutputs: string[] }

/** Why a call gave no judged values, without what it cost. */
export type FlywheelJudgeCallFailure = Pick<FlywheelJudgeFailure, 'code' | 'message' | 'retryable'>

/** One call whose output is validated, and sent back for repair when it fails. */
type FlywheelValidatedCall<Judged> = {
  system: string
  repairSystem: string
  payload: object
  /** What a repaired output may name; sent with the repair request. */
  repairNames: object
  /** The output-token ceiling of each round; the judge's `maxOutputTokens` when absent. */
  maxOutputTokens?: number
  /** Read one raw output; `lastRound` says no repair follows. */
  read(raw: string, lastRound: boolean): FlywheelJudgeOutputReading<Judged>
}

/**
 * Call the model, validate its output, and send a rejected output back for
 * repair with the errors quoted, as many rounds as configured.
 * @param calls - the model route, the judge's settings, and its log.
 * @param call - the prompts, the payload, and how an output is read.
 * @param model - the model.
 * @param signal - aborts the calls.
 * @param cost - the judging's cost so far; each round is added to it.
 * @returns the judged values, or why there are none; it never throws for a model's failure.
 */
export async function callFlywheelJudgeValidated<Judged>(
  calls: FlywheelJudgeCalls,
  call: FlywheelValidatedCall<Judged>,
  model: FlywheelJudgeModel,
  signal: AbortSignal,
  cost: FlywheelJudgingCost,
): Promise<{ ok: true; judged: Judged } | { ok: false; failure: FlywheelJudgeCallFailure }> {
  const { judgeConfig } = calls
  const maxOutputTokens = call.maxOutputTokens ?? judgeConfig.maxOutputTokens
  let system = call.system
  let prompt = JSON.stringify(call.payload)
  for (let round = 0; ; round += 1) {
    const answer = await callFlywheelJudgeModel(calls.llm, {
      model,
      system,
      prompt,
      maxTokens: maxOutputTokens,
      temperature: judgeConfig.temperature,
      ...judgeConfig.reasoningEffort === undefined ? {} : { reasoningEffort: judgeConfig.reasoningEffort },
      timeoutMs: judgeConfig.callTimeoutMs,
      signal,
    })
    cost.modelCalls += 1
    cost.usedTokens += answer.usedTokens
    if (answer.kind === 'failed') {
      return { ok: false, failure: { code: answer.code, message: answer.message.slice(0, FLYWHEEL_JUDGE_FAILURE_MESSAGE_MAX_CHARS), retryable: answer.retryable } }
    }
    cost.rawOutputs.push(answer.text)
    const lastRound = round >= judgeConfig.repairRounds
    const reading = call.read(answer.text, lastRound)
    if (reading.ok) return reading
    const errors = [...answer.cutOff ? [`the output stopped at the limit of ${maxOutputTokens} output tokens`] : [], ...reading.errors]
    if (lastRound) return { ok: false, failure: { code: 'invalid_output', message: errors.join('; ').slice(0, FLYWHEEL_JUDGE_FAILURE_MESSAGE_MAX_CHARS), retryable: false } }
    calls.logger.warn(`lyteboat flywheel judge: the model's output failed validation (${errors.length} errors); asking for a repair`)
    system = call.repairSystem
    prompt = JSON.stringify({ invalid_output: answer.text, validation_errors: errors, ...call.repairNames })
  }
}
