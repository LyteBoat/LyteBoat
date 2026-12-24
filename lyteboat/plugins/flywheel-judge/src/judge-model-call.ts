/**
 * One model call of the judge, through dsh's `llm` service: one prompt under
 * its own deadline, answered with the text and the tokens it used, or with
 * why there is no answer. The call belongs to no session and writes no
 * record. A failure is an outcome, never an exception.
 * @module @lyteboat/flywheel-judge/judge-model-call
 */

import type { Context } from '@deepseek-ai/cordis'
import { BlockAssembler, ReasoningEffortId, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { BuiltinLlmFailureCode, GenerateOptions, LlmFailure, TokenUsage } from '@deepseek-ai/dsh-llm'
import { LYTEBOAT_AUX_LLM_SOURCE } from '@lyteboat/contracts'
import type { FlywheelJudgeFailure, FlywheelJudgeModel } from '@lyteboat/contracts/flywheel'

/** One call. */
type FlywheelJudgeModelCall = {
  model: FlywheelJudgeModel
  system: string
  prompt: string
  maxTokens: number
  temperature: number
  reasoningEffort?: string
  timeoutMs: number
  /** The caller's signal; its abort ends the call as `aborted`. */
  signal: AbortSignal
}

/** How a failed call is classed: the judge's code for it, and whether another try later can end otherwise. */
type FlywheelJudgeModelFailure = { code: Exclude<FlywheelJudgeFailure['code'], 'invalid_output'>; retryable: boolean }

/** What a call came back with; `cutOff` marks an answer that stopped at `maxTokens`. */
type FlywheelJudgeModelAnswer =
  | { kind: 'answer'; text: string; cutOff: boolean; usedTokens: number }
  | (FlywheelJudgeModelFailure & { kind: 'failed'; message: string; usedTokens: number })

/** dsh failure codes that say no provider answers for this model as configured; another try changes nothing. */
const MODEL_UNAVAILABLE_CODES: ReadonlySet<string> = new Set<BuiltinLlmFailureCode>([
  'NO_ADAPTER', 'UNKNOWN_MODEL', 'MODEL_UNSUPPORTED', 'AUTH', 'MISSING_CREDENTIAL', 'INVALID_CREDENTIAL', 'NO_CREDENTIAL_STORE', 'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_TOKEN_INVALID',
])

const RATE_LIMIT_CODE: BuiltinLlmFailureCode = 'RATE_LIMIT'

/**
 * The dsh failure codes, beside the rate limit, that another try can get past:
 * the provider or the connection failed, not the request. Every other code
 * (the context window, a refusal, an invalid request, a spent quota, an
 * unclassified HTTP status) fails the same way on every try.
 */
const TRANSIENT_CODES: ReadonlySet<string> = new Set<BuiltinLlmFailureCode>(['EMPTY_RESPONSE', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED', 'MALFORMED_RESPONSE'])

function usedTokensOf(usage: TokenUsage | undefined): number {
  if (usage === undefined) return 0
  return usage.totalTokens ?? usage.inputTokens + usage.outputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
}

function modelFailureOf(failure: Pick<LlmFailure, 'code'>): FlywheelJudgeModelFailure {
  if (failure.code === RATE_LIMIT_CODE) return { code: 'rate_limited', retryable: true }
  if (MODEL_UNAVAILABLE_CODES.has(failure.code)) return { code: 'model_unavailable', retryable: false }
  return { code: 'provider_error', retryable: TRANSIENT_CODES.has(failure.code) }
}

/**
 * Send one prompt and collect the answer.
 * @param llm - dsh's `llm` service.
 * @param call - the model, the prompt, and the limits.
 * @returns the answer's text and token use, or the failure's code, whether it is worth another try, and what the attempt still cost.
 */
export async function callFlywheelJudgeModel(llm: Context['llm'], call: FlywheelJudgeModelCall): Promise<FlywheelJudgeModelAnswer> {
  const timeout = AbortSignal.timeout(call.timeoutMs)
  const options: GenerateOptions = {
    provider: call.model.provider,
    model: call.model.model,
    ...call.reasoningEffort === undefined ? {} : { reasoningEffort: ReasoningEffortId(call.reasoningEffort) },
    messages: [createUserMessage({ content: [{ type: 'text', text: call.prompt }], source: { kind: LYTEBOAT_AUX_LLM_SOURCE } })],
    system: call.system,
    maxTokens: call.maxTokens,
    temperature: call.temperature,
    signal: AbortSignal.any([call.signal, timeout]),
  }
  const assembler = new BlockAssembler()
  let thrown: { message: string } | undefined
  try {
    for await (const chunk of llm.stream(options)) assembler.push(chunk)
  } catch (error: unknown) {
    // The llm service turns an adapter's throw into a finish chunk; what still throws is an `llm/stream` listener.
    thrown = { message: error instanceof Error ? error.message : String(error) }
  }
  const usedTokens = usedTokensOf(assembler.usage)
  const finish = assembler.finish
  const failure = finish.kind === 'error' || finish.kind === 'aborted' ? finish.failure : undefined
  if (call.signal.aborted) return { kind: 'failed', code: 'aborted', retryable: false, message: 'the judging was aborted', usedTokens }
  if (timeout.aborted) return { kind: 'failed', code: 'provider_error', retryable: true, message: `the model did not answer within ${call.timeoutMs} ms`, usedTokens }
  if (failure !== undefined) return { kind: 'failed', ...modelFailureOf(failure), message: `${failure.code}: ${failure.message}`, usedTokens }
  if (thrown !== undefined) return { kind: 'failed', code: 'provider_error', retryable: false, message: thrown.message, usedTokens }
  const text = assembler.blocks().filter(block => block.type === 'text').map(block => block.text).join('')
  return { kind: 'answer', text, cutOff: finish.kind === 'max-tokens', usedTokens }
}
