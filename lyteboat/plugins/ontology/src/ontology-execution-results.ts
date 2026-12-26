/**
 * What the execute runner hands back: how far one validation or one execution
 * got, and the sentence that tells the model its next step. The Chinese texts
 * and the snake_case keys are the reference implementation's, kept verbatim
 * so the model reads the same result in both.
 * @module @lyteboat/ontology/ontology-execution-results
 */

import type { JsonValue } from '@lyteboat/contracts'
import type { OntologyExecutionResult, OntologyExecutionStatus } from '@lyteboat/contracts/ontology'
import type { OntologyReceipt } from './ontology-decision.ts'
import type { OntologyParamError, OntologyRuleEvaluation } from './ontology-query-results.ts'

const NEXT_STEP_BY_STATUS: Readonly<Record<OntologyExecutionStatus, string>> = {
  invalid: '没有这个动作、这个对象或这笔办理，或者调用的写法不对。照 reason 改；编号是用户给的，请用户核对。',
  missing_input: '向用户要 reason 里缺的参数，不替用户填。',
  forbidden: '当前用户不能办这个对象。把 reason 告诉用户，不提交，不换别的入口再试。',
  rejected: '不能办。把 reason 告诉用户，不提交。',
  unknown: '有数据没取到，不等于能办，也不等于不能办。照 reason 告诉用户，请用户稍后再试。',
  valid: '可以办。用 submit 提交，参数不变。',
  disabled: '这里只能核对，不能提交。告诉用户这里办不了。',
  pending_confirmation: '等用户在页面上确认。不替用户确认，不重复提交。用户说确认过了，用 status 带 execution_id 查。用户说不办了，用 cancel 带 execution_id 取消。',
  submitting: '正在办。稍后用 status 带 execution_id 查，不重新提交。',
  succeeded: '办成了。把 receipt 告诉用户。',
  failed: '没办成。把 reason 告诉用户。',
  uncertain: '不知道办没办成。照实告诉用户，不说成了，也不说没成。用户要再试，用一模一样的参数再 submit 一次，引擎会接着这一笔重试；参数改了就是另一笔。',
  expired: '这一笔作废了。还要办就重新 validate。',
  cancelled: '这一笔已取消。还要办就重新 validate。',
}

// A cancel only cancels an execution that still waits for its user. Any other
// state is returned as it stands, and these say that the cancel did not happen.
const NEXT_STEP_AFTER_CANCEL: Readonly<Partial<Record<OntologyExecutionStatus, string>>> = {
  cancelled: '这一笔已取消，不会再办，告诉用户。还要办就重新 validate。',
  pending_confirmation: '没取消成，这一笔还在等确认。再用 cancel 取消一次。',
  submitting: '没取消成：这一笔已经在办了。稍后用 status 带 execution_id 查结果，照实告诉用户。',
  succeeded: '没取消成：这一笔已经办成了。把 receipt 告诉用户，不说已取消。',
  failed: '不用取消：这一笔没办成。把 reason 告诉用户。',
  uncertain: '没取消成：这一笔已经提交过，不知道办没办成。照实告诉用户，不说已取消。',
  expired: '不用取消：这一笔已经作废，不会再办。',
}

const NEXT_STEP_CONFIRM_AFTER_SUBMIT = '提交后要用户在页面上确认。'
const NEXT_STEP_TELL_NOTICES = 'notices 里的提醒要告诉用户。'

/** The next step when the params the model wrote are illegal: it corrects them itself. */
export const ONTOLOGY_NEXT_STEP_FIX_PARAMS = 'params 不合法。照 reason 改好 params 再调一次，不用问用户。'

/**
 * What the model does next once an execution stands at a status. Every domain gets the same sentence.
 * @param status - where the execution stands.
 * @param situation - `needsConfirmation`: the action waits for its user after a submit. `paramsIllegal`: an `invalid` that came from illegal params, which the model corrects itself. `cancelling`: the result answers a cancel, and says whether it happened.
 * @returns the sentence.
 */
export function ontologyExecutionNextStep(
  status: OntologyExecutionStatus,
  situation: { needsConfirmation?: boolean; paramsIllegal?: boolean; cancelling?: boolean } = {},
): string {
  if (status === 'invalid' && situation.paramsIllegal === true) return ONTOLOGY_NEXT_STEP_FIX_PARAMS
  const afterCancel = situation.cancelling === true ? NEXT_STEP_AFTER_CANCEL[status] : undefined
  if (afterCancel !== undefined) return afterCancel
  const nextStep = NEXT_STEP_BY_STATUS[status]
  return status === 'valid' && situation.needsConfirmation === true ? nextStep + NEXT_STEP_CONFIRM_AFTER_SUBMIT : nextStep
}

/**
 * One validation or execution as the runner holds it. `executionId` is set
 * only for an execution the ledger holds. `paramErrors` lists the params that
 * failed validation: the wrong ones under `invalid`, the missing ones under
 * `missing_input`, each named by its path. `mode` is an
 * `OntologyExecutionMode`, or what the caller wrote when it is none of them.
 * `params` is what a submit sends: validated, defaults filled in, JSON, with
 * an id where a field references an object; empty when the params failed
 * validation. `notices` are the passing rules' notices in the order judged,
 * empty when the check did not pass. Each of `rules` carries the object it
 * judged: the subject, or one the params reference.
 */
export interface OntologyExecutionOutcome {
  readonly actionId: string
  readonly subjectId: string
  readonly mode: string
  readonly status: OntologyExecutionStatus
  readonly reason: string
  readonly paramErrors: readonly OntologyParamError[]
  readonly rules: readonly OntologyRuleEvaluation[]
  readonly needsConfirmation: boolean
  readonly executionId: string
  readonly receipt: OntologyReceipt | undefined
  readonly params: Readonly<Record<string, JsonValue>>
  readonly notices: readonly string[]
}

/**
 * Build an outcome from what a caller knows; the rest is empty.
 * @param known - the action, the subject, the mode, and the status, with any other field.
 * @returns the outcome.
 */
export function ontologyExecutionOutcome(
  known: Pick<OntologyExecutionOutcome, 'actionId' | 'subjectId' | 'mode' | 'status'> & Partial<OntologyExecutionOutcome>,
): OntologyExecutionOutcome {
  return { reason: '', paramErrors: [], rules: [], needsConfirmation: false, executionId: '', receipt: undefined, params: {}, notices: [], ...known }
}

/**
 * The result the model, the confirm route, the cancel route, and the status
 * route read: the same keys in every status. Evidence sits at the top level,
 * one entry per (fact, source). `next` follows the status, with one more
 * sentence when there are notices. `missing` lists the missing params' paths
 * under `missing_input`, and the facts the rules lacked otherwise.
 * @param outcome - the runner's outcome.
 * @returns the result as plain JSON.
 */
export function ontologyExecutionResultOf(outcome: OntologyExecutionOutcome): OntologyExecutionResult {
  const nextStep = ontologyExecutionNextStep(outcome.status, {
    needsConfirmation: outcome.needsConfirmation,
    paramsIllegal: outcome.paramErrors.length > 0,
    cancelling: outcome.mode === 'cancel',
  })
  const missing = new Set<string>(outcome.status === 'missing_input' ? outcome.paramErrors.map(paramError => paramError.name) : [])
  const evidence = new Map<string, { [key: string]: JsonValue }>()
  for (const evaluation of outcome.rules) {
    for (const lackedFact of evaluation.decision.missing) missing.add(lackedFact)
    for (const factEvidence of evaluation.evidence) {
      const evidenceKey = JSON.stringify([factEvidence.fact, factEvidence.source])
      if (!evidence.has(evidenceKey)) evidence.set(evidenceKey, factEvidence.toDict())
    }
  }
  return {
    action: outcome.actionId,
    subject_id: outcome.subjectId,
    params: { ...outcome.params },
    mode: outcome.mode,
    status: outcome.status,
    reason: outcome.reason,
    next: nextStep + (outcome.notices.length > 0 ? NEXT_STEP_TELL_NOTICES : ''),
    notices: [...outcome.notices],
    param_errors: outcome.paramErrors.map(paramError => ({ name: paramError.name, message: paramError.message })),
    rules: outcome.rules.map(evaluation => ({
      rule_id: evaluation.ruleId,
      subject_id: evaluation.subjectId,
      status: evaluation.decision.outcome,
      reason: evaluation.decision.reason,
      missing: [...evaluation.decision.missing],
    })),
    missing: [...missing],
    evidence: [...evidence.values()],
    needs_confirmation: outcome.needsConfirmation,
    execution_id: outcome.executionId,
    receipt: outcome.receipt === undefined
      ? null
      : { ref: outcome.receipt.ref, summary: outcome.receipt.summary, changes: [...(outcome.receipt.changes ?? [])] },
  }
}

/**
 * An execution result as a plain JSON object, for the places that take any tool's result.
 * @param result - what the execute runner returned.
 * @returns the same fields in the same order.
 */
export function ontologyExecutionResultJson(result: OntologyExecutionResult): { [key: string]: JsonValue } {
  return {
    ...result,
    notices: [...result.notices],
    param_errors: result.param_errors.map(paramError => ({ ...paramError })),
    rules: result.rules.map(rule => ({ ...rule, missing: [...rule.missing] })),
    missing: [...result.missing],
    evidence: result.evidence.map(evidence => ({ ...evidence })),
    receipt: result.receipt === null ? null : { ...result.receipt, changes: [...result.receipt.changes] },
  }
}
