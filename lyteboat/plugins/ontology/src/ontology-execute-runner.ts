/**
 * The execute runner: validate the params and the rules, wait for the user's
 * confirmation, write the ledger before submitting, and keep the receipt. It
 * never calls a model. The Chinese reasons are the reference implementation's,
 * kept verbatim so the model reads the same result in both.
 * @module @lyteboat/ontology/ontology-execute-runner
 */

import { createHash, randomUUID } from 'node:crypto'
import type { JsonValue } from '@lyteboat/contracts'
import type {
  OntologyExecutionEntry,
  OntologyExecutionMode,
  OntologyExecutionResult,
  OntologyExecutionStatus,
  OntologyExecutionStore,
  OntologyExecutionTransition,
  OntologyRunCheckOutcome,
} from '@lyteboat/contracts/ontology'
import { ontologyActorOf } from './ontology-actor.ts'
import type { OntologyActor } from './ontology-actor.ts'
import { accept, OntologySubmitRefused } from './ontology-decision.ts'
import type { OntologyDecision, OntologyReceipt } from './ontology-decision.ts'
import type { OntologyActionDeclaration } from './ontology-declarations.ts'
import { ontologyLackingParamErrors, ontologyParamErrors, ontologyParamErrorsReason } from './ontology-entry-inputs.ts'
import { ontologyExecutionOutcome, ontologyExecutionResultOf } from './ontology-execution-results.ts'
import type { OntologyExecutionOutcome } from './ontology-execution-results.ts'
import { bindOntologyFacts } from './ontology-fact-binding.ts'
import { describeOntologyFields } from './ontology-field-details.ts'
import type { OntologyGraph } from './ontology-graph.ts'
import { ontologyPlainValue, ontologyValueDigest } from './ontology-query-results.ts'
import type { OntologyFactEvidence, OntologyParamError, OntologyRuleEvaluation } from './ontology-query-results.ts'
import { OntologyGatheredFacts, ontologyRaiseSite } from './ontology-query-runner.ts'
import type { OntologyFetchedFact, OntologyQueryRequest, OntologyQueryRunner, OntologyReferencedObject } from './ontology-query-runner.ts'
import type { OntologyAsset, OntologyRegistry } from './ontology-registry.ts'
import { OntologyRunCall, OntologyRunRecorder } from './ontology-run-recorder.ts'
import { ontologyDecisionStepOutcome } from './ontology-run-trace.ts'
import type { OntologyRunTrace } from './ontology-run-trace.ts'

/** What the runner needs of a loaded ontology: the graph, the registry, the query runner, and the gateway instances by asset id. */
export interface OntologyExecuteRuntime {
  readonly graph: OntologyGraph
  readonly registry: OntologyRegistry
  readonly queryRunner: OntologyQueryRunner
  readonly gateways: ReadonlyMap<string, unknown>
}

/** Where the runner reports a submit function that threw. */
export interface OntologyExecuteRunnerLog {
  error(message: string): void
}

/** Whose executions a runner writes, and where it reports. */
export interface OntologyExecuteRunnerOwner {
  /** The agent the ledger rows belong to. */
  agentId?: string
  log?: OntologyExecuteRunnerLog
}

/** What a submit names beside the action, the subject, and the params. */
export interface OntologySubmitRequest {
  /** Calls with the same params inside one scope are one execution. */
  requestScope: string
  sessionId: string
  userId: string
  /** What the current user's request carried; rules and the submit function read it from the actor. */
  actorContext?: Readonly<Record<string, JsonValue>>
}

type OntologyJsonObject = { [key: string]: JsonValue }

// An execution in one of these is never checked or submitted again.
const SETTLED_STATUSES: ReadonlySet<string> = new Set<OntologyExecutionStatus>(['succeeded', 'failed', 'expired', 'cancelled'])
const RUN_OUTCOME_BY_STATUS: Readonly<Partial<Record<OntologyExecutionStatus, OntologyRunCheckOutcome>>> = {
  valid: 'passed',
  forbidden: 'refused',
  rejected: 'refused',
  unknown: 'missed',
}
const RETRY_REASON = '这是接着上一次结果不明的那一笔重试，用的是同一个幂等键'

/** The facts a submit function needs: the fetched ones under their keys, the missing ones (fact name to reason), the evidence, the key the idempotency key goes under, and where a missing fact stopped. */
interface OntologySubmitFacts {
  readonly facts: Readonly<Record<string, unknown>>
  readonly missing: Readonly<Record<string, string>>
  readonly evidence: readonly OntologyFactEvidence[]
  readonly idempotencyKeyFact: string | undefined
  readonly stoppedAt: string
}

/** One check. A `valid` one carries what the submit needs: the action's fields, the facts, and the facts' digest. */
interface OntologyExecutionCheck {
  readonly outcome: OntologyExecutionOutcome
  readonly action?: OntologyActionDeclaration
  readonly actionFields?: unknown
  readonly submitFacts: Readonly<Record<string, unknown>>
  readonly idempotencyKeyFact: string | undefined
  readonly factsDigest: string
}

/** The request a ledger row stores: the params a submit sends, the rules' notices, and the actor's request context. */
interface OntologyStoredRequest {
  readonly params: OntologyJsonObject
  readonly notices: readonly string[]
  readonly actorContext: OntologyJsonObject
}

/**
 * What one check judges: the subject's request, and each object the params
 * reference with its own request. `notices` collects the passing rules'
 * notices in the order judged, each sentence once.
 */
class OntologyActionSubjects {
  readonly notices = new Set<string>()

  constructor(
    readonly subjectRequest: OntologyQueryRequest,
    readonly references: readonly (readonly [OntologyReferencedObject, OntologyQueryRequest])[],
  ) {}

  takeNotices(request: OntologyQueryRequest): void {
    for (const notice of request.notices()) this.notices.add(notice)
  }
}

function uncheckedOf(outcome: OntologyExecutionOutcome): OntologyExecutionCheck {
  return { outcome, submitFacts: {}, idempotencyKeyFact: undefined, factsDigest: '' }
}

/** Record a check in the run. Params that failed validation and an object that does not exist are not a check. */
function takeCheck(call: OntologyRunCall, outcome: OntologyExecutionOutcome): void {
  call.outcome = RUN_OUTCOME_BY_STATUS[outcome.status] ?? ''
  if (call.stoppedAt === '') return
  const reasons = new Map<string, [string, string]>()
  const told: [string, string] = [call.stoppedAt, outcome.reason]
  const others = outcome.rules
    .filter(rule => rule.decision.outcome !== 'accept')
    .map((rule): [string, string] => [rule.stoppedAt !== '' ? rule.stoppedAt : rule.ruleId, rule.decision.reason])
  for (const reason of [told, ...others]) {
    const reasonKey = JSON.stringify(reason)
    if (!reasons.has(reasonKey)) reasons.set(reasonKey, reason)
  }
  call.reasons = [...reasons.values()]
}

function sortedKeysJson(plain: JsonValue): string {
  if (plain === null || typeof plain !== 'object') return JSON.stringify(plain)
  if (Array.isArray(plain)) return `[${plain.map(sortedKeysJson).join(',')}]`
  return `{${Object.keys(plain).toSorted().map(key => `${JSON.stringify(key)}:${sortedKeysJson(plain[key] ?? null)}`).join(',')}}`
}

function sha256Prefix(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 32)
}

/** The digest leaves out when a fact was fetched: the same facts fetched a moment later digest the same. */
function factsDigestOf(evidence: readonly OntologyFactEvidence[]): string {
  const lines = new Set(evidence.map(factEvidence => JSON.stringify([factEvidence.fact, factEvidence.source, factEvidence.found, factEvidence.valueDigest])))
  return ontologyValueDigest([...lines].toSorted())
}

/**
 * Params that failed validation: `invalid` when any is wrong, `missing_input`
 * when some are only missing. With both, the wrong ones win and the reason
 * lists the missing ones too.
 */
function paramsNotValidated(outcome: OntologyExecutionOutcome, lacking: readonly string[], illegal: readonly OntologyParamError[]): OntologyExecutionOutcome {
  return {
    ...outcome,
    status: illegal.length > 0 ? 'invalid' : 'missing_input',
    reason: ontologyParamErrorsReason(illegal, lacking),
    paramErrors: illegal.length > 0 ? illegal : ontologyLackingParamErrors(lacking),
  }
}

/** A confirmation rebuilds the actor from the stored context, so the context's values are JSON. */
function storedRequestJson(stored: OntologyStoredRequest): string {
  return sortedKeysJson({ params: stored.params, notices: [...stored.notices], actor_context: stored.actorContext })
}

function storedRequestOf(paramsJson: string): OntologyStoredRequest {
  // The ledger row is the runner's own writing: storedRequestJson wrote these three keys.
  const stored = JSON.parse(paramsJson) as { params: OntologyJsonObject; notices: string[]; actor_context: OntologyJsonObject }
  return { params: stored.params, notices: stored.notices, actorContext: stored.actor_context }
}

function receiptOf(receiptJson: string): OntologyReceipt | undefined {
  if (receiptJson === '') return undefined
  // The ledger row is the runner's own writing: commit wrote the receipt it validated.
  return JSON.parse(receiptJson) as OntologyReceipt
}

/** A submit function is domain code: whatever it returns is a receipt only with a `ref` and a `summary`. */
function receiptReturned(returned: unknown): OntologyReceipt | undefined {
  if (typeof returned !== 'object' || returned === null) return undefined
  const { ref, summary, changes } = returned as { ref?: unknown; summary?: unknown; changes?: unknown }
  if (typeof ref !== 'string' || typeof summary !== 'string') return undefined
  return { ref, summary, changes: Array.isArray(changes) ? changes.map(String) : [] }
}

/** The execution as its ledger row stands now. No row and another user's row are the same outcome. */
function executionOutcomeOf(entry: OntologyExecutionEntry | undefined): OntologyExecutionOutcome {
  if (entry === undefined) return ontologyExecutionOutcome({ actionId: '', subjectId: '', mode: 'submit', status: 'invalid', reason: '没有这笔办理' })
  // The ledger holds only the statuses the runner wrote.
  const status = entry.status as OntologyExecutionStatus
  const stored = storedRequestOf(entry.paramsJson)
  return ontologyExecutionOutcome({
    actionId: entry.actionId,
    subjectId: entry.subjectId,
    mode: 'submit',
    status,
    reason: entry.error,
    needsConfirmation: status === 'pending_confirmation',
    executionId: entry.executionId,
    receipt: receiptOf(entry.receiptJson),
    params: stored.params,
    notices: stored.notices,
  })
}

/** Why a waiting execution cannot be submitted as it stands after the check was run again; empty when it can. */
function staleReasonOf(check: OntologyExecutionCheck, entry: OntologyExecutionEntry): string {
  if (check.outcome.paramErrors.length > 0) return '参数读不回来，请重新发起'
  if (check.outcome.status === 'invalid') return `${check.outcome.reason}，请重新发起`
  if (check.outcome.status !== 'valid') return '规则不再通过，请重新发起'
  if (check.factsDigest !== entry.factsDigest) return '依据的数据变了，请重新发起'
  return ''
}

/** The unmet rule the user is told about: the first rejected one, or the first unknown one when none is rejected. */
function firstUnmet(judged: readonly (readonly [string, OntologyRuleEvaluation])[]): readonly [string, OntologyRuleEvaluation] | undefined {
  return judged.find(([, rule]) => rule.decision.outcome === 'reject') ?? judged.find(([, rule]) => rule.decision.outcome === 'unknown')
}

async function ownedExecution(store: OntologyExecutionStore, executionId: string, userId: string): Promise<OntologyExecutionEntry | undefined> {
  const entry = await store.getExecution(executionId)
  return entry === undefined || entry.userId !== userId ? undefined : entry
}

/**
 * Compare and move an execution once. Moving to a settled status clears the
 * actor's context from the row: it may hold a credential, and the execution
 * never uses it again. A waiting and an uncertain execution keep it, since a
 * confirmation and a retry rebuild the actor from it.
 * @returns the row as it stands after, and whether this call moved it; when it did not, the row is as whoever moved it first left it.
 */
async function moveExecution(
  store: OntologyExecutionStore,
  executionId: string,
  fromStatus: OntologyExecutionStatus,
  toStatus: OntologyExecutionStatus,
  written: { error?: string; receiptJson?: string } = {},
): Promise<[OntologyExecutionOutcome, boolean]> {
  const transition: OntologyExecutionTransition = { updatedAt: Date.now(), ...written }
  if (SETTLED_STATUSES.has(toStatus)) {
    const entry = await store.getExecution(executionId)
    if (entry !== undefined) transition.paramsJson = storedRequestJson({ ...storedRequestOf(entry.paramsJson), actorContext: {} })
  }
  const moved = await store.transitionExecution(executionId, fromStatus, toStatus, transition)
  return [executionOutcomeOf(await store.getExecution(executionId)), moved]
}

/**
 * Executes an action: the params are legal, the rules pass, an action that
 * needs it waits for its user, and then the submit function is called once
 * and its ending is written down.
 *
 * A validation, a submit, and a confirmation judge the subject's guard rules
 * first; an action does not list them in `requires`. An object the params
 * reference by id is fetched and guarded too, and a rule in `requires` that
 * is declared on its type is judged once per such object; one that fails
 * stops the whole submit.
 *
 * The submit function only calls the business system. Only the call that
 * created the row as `submitting`, or moved it there, submits; so a row's
 * submit function runs once each time the row enters `submitting`. An
 * uncertain row may enter again with the same idempotency key, by which the
 * business system recognizes the same execution. Without a store the runner
 * only validates.
 */
export class OntologyExecuteRunner {
  private readonly recorder: OntologyRunRecorder
  private readonly agentId: string
  private readonly log: OntologyExecuteRunnerLog | undefined

  /**
   * @param runtime - the loaded ontology.
   * @param store - the execution ledger; absent, a submit answers `disabled`.
   * @param recorder - writes every validation, submit, and confirmation to the run log; absent, nothing is logged.
   * @param owner - the agent the ledger rows belong to, and where a throwing submit function is reported.
   */
  constructor(
    private readonly runtime: OntologyExecuteRuntime,
    private readonly store: OntologyExecutionStore | undefined,
    recorder?: OntologyRunRecorder,
    owner: OntologyExecuteRunnerOwner = {},
  ) {
    this.recorder = recorder ?? new OntologyRunRecorder(runtime.graph)
    this.agentId = owner.agentId ?? ''
    this.log = owner.log
  }

  /**
   * Check whether an action can be executed. Writes no ledger row and calls no business system.
   * @param actionId - the action.
   * @param subjectId - the object it is executed on.
   * @param params - what the caller filled in.
   * @param actor - the current user; without one, a rule or a guard rule that needs it cannot be judged.
   * @returns the result.
   */
  async validate(actionId: string, subjectId: string, params: Readonly<Record<string, unknown>>, actor?: OntologyActor): Promise<OntologyExecutionResult> {
    const call = new OntologyRunCall('execute', 'validate', actionId, subjectId, actor?.sessionId ?? '')
    return this.recorder.recording(call, async () => ontologyExecutionResultOf((await this.check(actionId, subjectId, params, 'validate', actor, call)).outcome))
  }

  /**
   * Check, and when the check passes write a ledger row: an action that needs
   * confirmation stops at `pending_confirmation`, any other is submitted at
   * once. Calls with the same params inside one `requestScope` are one
   * execution, and the repeated call does not submit again. When this user's
   * same execution ended uncertain and the scope is a new one, the call
   * retries that execution.
   * @param actionId - the action.
   * @param subjectId - the object it is executed on.
   * @param params - what the caller filled in.
   * @param submitRequest - the scope, the session, the user, and the user's request context.
   * @returns the result.
   */
  async submit(actionId: string, subjectId: string, params: Readonly<Record<string, unknown>>, submitRequest: OntologySubmitRequest): Promise<OntologyExecutionResult> {
    const call = new OntologyRunCall('execute', 'submit', actionId, subjectId, submitRequest.sessionId)
    return this.recorder.recording(call, async () => {
      const actor = ontologyActorOf(submitRequest.userId, submitRequest.sessionId, submitRequest.actorContext ?? {})
      const outcome = await this.submitChecked(call, params, submitRequest.requestScope, actor)
      call.executionId = outcome.executionId
      return ontologyExecutionResultOf(outcome)
    })
  }

  private async submitChecked(call: OntologyRunCall, params: Readonly<Record<string, unknown>>, requestScope: string, actor: OntologyActor): Promise<OntologyExecutionOutcome> {
    const { entryId: actionId, subjectId } = call
    const check = await this.check(actionId, subjectId, params, 'submit', actor, call)
    if (check.outcome.status !== 'valid') return check.outcome
    const store = this.store
    if (store === undefined) return { ...check.outcome, status: 'disabled', reason: '这里不真办理' }
    const fingerprint = sha256Prefix(sortedKeysJson({ action_id: actionId, subject_id: subjectId, params: { ...check.outcome.params }, user_id: actor.userId }))
    const requestJson = storedRequestJson({ params: { ...check.outcome.params }, notices: check.outcome.notices, actorContext: { ...actor.context } })
    const needsConfirmation = check.outcome.needsConfirmation
    if (needsConfirmation) {
      const [unsettled] = await store.findExecutionsByFingerprint(fingerprint, ['pending_confirmation', 'submitting'])
      if (unsettled !== undefined) return executionOutcomeOf(unsettled)
    }
    const requestKey = sha256Prefix(`${requestScope}:${fingerprint}`)
    const uncertain = await store.findExecutionsByFingerprint(fingerprint, ['uncertain'])
    const sameRequest = uncertain.find(previous => previous.requestKey === requestKey)
    if (sameRequest !== undefined) return executionOutcomeOf(sameRequest)
    const [retried] = uncertain
    if (retried !== undefined) return this.retryUncertain(call, store, retried, check, requestKey, requestJson)
    const firstStatus: OntologyExecutionStatus = needsConfirmation ? 'pending_confirmation' : 'submitting'
    const now = Date.now()
    const entry: OntologyExecutionEntry = {
      executionId: randomUUID().replaceAll('-', ''),
      requestKey,
      fingerprint,
      agentId: this.agentId,
      actionId,
      subjectId,
      paramsJson: requestJson,
      status: firstStatus,
      factsDigest: check.factsDigest,
      graphVersion: this.runtime.graph.versionId,
      sessionId: actor.sessionId,
      userId: actor.userId,
      createdAt: now,
      updatedAt: now,
      receiptJson: '',
      error: '',
    }
    const stored = await store.createExecution(entry)
    if (stored.executionId !== entry.executionId) return executionOutcomeOf(stored)
    call.executionId = entry.executionId
    call.applied = true
    if (needsConfirmation) return { ...check.outcome, status: firstStatus, executionId: entry.executionId }
    return this.commit(store, entry, check)
  }

  /**
   * Execute an uncertain row once more under its own `executionId` as the
   * idempotency key. The row takes this round's request key, graph version,
   * and request, so a repeated call in this round lands on it. An action
   * that needs confirmation goes back to waiting; any other is submitted by
   * the one call that moved the row to `submitting`, and a call that did not
   * move it returns the row as it stands.
   */
  private async retryUncertain(
    call: OntologyRunCall,
    store: OntologyExecutionStore,
    entry: OntologyExecutionEntry,
    check: OntologyExecutionCheck,
    requestKey: string,
    requestJson: string,
  ): Promise<OntologyExecutionOutcome> {
    const executionId = entry.executionId
    const needsConfirmation = check.outcome.needsConfirmation
    const retryStatus: OntologyExecutionStatus = needsConfirmation ? 'pending_confirmation' : 'submitting'
    const claimed = await store.transitionExecution(executionId, 'uncertain', retryStatus, {
      updatedAt: Date.now(),
      error: RETRY_REASON,
      factsDigest: check.factsDigest,
      graphVersion: this.runtime.graph.versionId,
      requestKey,
      paramsJson: requestJson,
    })
    if (!claimed) return executionOutcomeOf(await store.getExecution(executionId))
    call.executionId = executionId
    call.applied = true
    if (needsConfirmation) return { ...check.outcome, status: retryStatus, reason: RETRY_REASON, executionId }
    const retried = await this.commit(store, entry, check)
    return retried.reason === RETRY_REASON ? retried : { ...retried, reason: `${RETRY_REASON}。${retried.reason}` }
  }

  /**
   * The user confirms a waiting execution: everything is checked again, and
   * it is submitted only when what it relied on has not changed. An execution
   * that is not waiting is returned as it stands, so a repeated confirmation
   * does not submit again. A fact that cannot be fetched now answers
   * `unknown` and leaves the execution waiting. A guard rule that fails now
   * answers `forbidden` and expires it. The check runs as the user and the
   * session on the row, with the request context stored at the submit;
   * objects the params reference are fetched again by the stored ids.
   * @param executionId - the execution.
   * @param userId - who confirms; another user's execution answers `invalid`.
   * @returns the result.
   */
  async confirm(executionId: string, userId: string): Promise<OntologyExecutionResult> {
    const call = new OntologyRunCall('execute', 'confirm')
    return this.recorder.recording(call, async () => ontologyExecutionResultOf(await this.confirmOwned(call, executionId, userId)))
  }

  private async confirmOwned(call: OntologyRunCall, executionId: string, userId: string): Promise<OntologyExecutionOutcome> {
    const store = this.store
    const entry = store === undefined ? undefined : await ownedExecution(store, executionId, userId)
    if (store === undefined || entry === undefined) return executionOutcomeOf(undefined)
    call.entryId = entry.actionId
    call.subjectId = entry.subjectId
    call.sessionId = entry.sessionId
    call.executionId = executionId
    if (entry.status !== 'pending_confirmation') return executionOutcomeOf(entry)
    const expire = async (error: string): Promise<OntologyExecutionOutcome> => {
      const [expired, moved] = await moveExecution(store, executionId, 'pending_confirmation', 'expired', { error })
      call.applied = moved
      return expired
    }
    if (entry.graphVersion !== this.runtime.graph.versionId) return expire('业务定义更新过，请重新发起')
    const stored = storedRequestOf(entry.paramsJson)
    const actor = ontologyActorOf(entry.userId, entry.sessionId, stored.actorContext)
    const check = await this.check(entry.actionId, entry.subjectId, stored.params, 'submit', actor, call)
    // Not fetched now is not "changed": the execution keeps waiting and the user may confirm later.
    if (check.outcome.status === 'unknown') return { ...check.outcome, executionId, needsConfirmation: true }
    if (check.outcome.status === 'forbidden') {
      await expire(check.outcome.reason)
      return { ...check.outcome, executionId }
    }
    const staleReason = staleReasonOf(check, entry)
    if (staleReason !== '') return { ...(await expire(staleReason)), rules: check.outcome.rules }
    const claimed = await store.transitionExecution(executionId, 'pending_confirmation', 'submitting', { updatedAt: Date.now() })
    if (!claimed) return executionOutcomeOf(await store.getExecution(executionId))
    call.applied = true
    return this.commit(store, entry, check)
  }

  /**
   * The user gives up a waiting execution: it becomes `cancelled`. In any
   * other state the execution is returned as it stands. The result's `mode`
   * is `cancel`, and its `next` says whether the cancel happened.
   * @param executionId - the execution.
   * @param userId - who cancels; another user's execution answers `invalid`.
   * @returns the result.
   */
  async cancel(executionId: string, userId: string): Promise<OntologyExecutionResult> {
    return ontologyExecutionResultOf({ ...(await this.cancelPending(executionId, userId)), mode: 'cancel' })
  }

  private async cancelPending(executionId: string, userId: string): Promise<OntologyExecutionOutcome> {
    const store = this.store
    if (store === undefined) return executionOutcomeOf(undefined)
    const entry = await ownedExecution(store, executionId, userId)
    if (entry === undefined || entry.status !== 'pending_confirmation') return executionOutcomeOf(entry)
    const [cancelled] = await moveExecution(store, executionId, 'pending_confirmation', 'cancelled')
    return cancelled
  }

  /**
   * Read where an execution stands. Changes nothing.
   * @param executionId - the execution.
   * @param userId - who asks; another user's execution answers `invalid`.
   * @returns the result.
   */
  async status(executionId: string, userId: string): Promise<OntologyExecutionResult> {
    const entry = this.store === undefined ? undefined : await ownedExecution(this.store, executionId, userId)
    return ontologyExecutionResultOf(executionOutcomeOf(entry))
  }

  private async check(
    actionId: string,
    subjectId: string,
    params: Readonly<Record<string, unknown>>,
    mode: OntologyExecutionMode,
    actor: OntologyActor | undefined,
    call: OntologyRunCall,
  ): Promise<OntologyExecutionCheck> {
    const check = await this.judge(actionId, subjectId, params, mode, actor, call.trace)
    takeCheck(call, check.outcome)
    return check
  }

  private async judge(
    actionId: string,
    subjectId: string,
    params: Readonly<Record<string, unknown>>,
    mode: OntologyExecutionMode,
    actor: OntologyActor | undefined,
    trace: OntologyRunTrace,
  ): Promise<OntologyExecutionCheck> {
    const invalid = ontologyExecutionOutcome({ actionId, subjectId, mode, status: 'invalid', reason: `没有这个动作：${actionId}` })
    const asset = this.runtime.registry.asset(actionId)
    if (asset === undefined || asset.declaration.kind !== 'action') return uncheckedOf(invalid)
    const action = asset.declaration
    const queryRunner = this.runtime.queryRunner
    const resolved = await queryRunner.resolveReferences([actionId], params, actor, trace)
    if (resolved.errors.length > 0) return uncheckedOf({ ...invalid, reason: ontologyParamErrorsReason(resolved.errors), paramErrors: resolved.errors })
    if (resolved.absent !== '') return uncheckedOf({ ...invalid, reason: resolved.absent })
    if (resolved.unknown !== '') return uncheckedOf({ ...invalid, status: 'unknown', reason: resolved.unknown })
    // A reference field's schema parses the id the caller wrote; the fetched object replaces it after.
    const parsed = action.fields.safeParse(params)
    if (!parsed.success) {
      const notValidated = ontologyParamErrors(parsed.error, describeOntologyFields(action.fields), params)
      return uncheckedOf(paramsNotValidated(invalid, notValidated.lacking, notValidated.errors))
    }
    // The fields were declared as a zod object, so its parsed value is an object.
    const validated = parsed.data as Readonly<Record<string, unknown>>
    const referenceNames = [...queryRunner.entryReferences(actionId).keys()].filter(name => validated[name] !== undefined && validated[name] !== null)
    // resolveReferences returns the params it was given, a record, with each referenced id replaced by its object.
    const resolvedGiven = resolved.given as Readonly<Record<string, unknown>>
    const actionFields = { ...validated, ...Object.fromEntries(referenceNames.map(name => [name, resolvedGiven[name]])) }
    // The action's own fields passed; the inputs the upstream rules and calculations need pass their own schemas next.
    const { callerParams: checkedParams, illegal, lacking } = queryRunner.checkCallerParams([actionId], actionFields)
    if (illegal.length > 0 || lacking.length > 0) return uncheckedOf(paramsNotValidated(invalid, lacking, illegal))
    const subjects = new OntologyActionSubjects(
      queryRunner.openRequest(subjectId, checkedParams, actor, trace),
      resolved.objects.map(referenced => [referenced, queryRunner.openReferenceRequest(referenced, checkedParams, actor, trace)] as const),
    )
    const refusal = await this.guardSubjects(action, subjects, invalid)
    if (refusal !== undefined) return uncheckedOf(refusal)
    const judged = await this.evaluateRequiredRules(actionId, action, subjects, trace)
    const rules = judged.map(([, evaluation]) => evaluation)
    const unmet = firstUnmet(judged)
    if (unmet !== undefined) {
      const [whose, rule] = unmet
      const isRejected = rule.decision.outcome === 'reject'
      trace.stop(rule.stoppedAt !== '' ? rule.stoppedAt : rule.ruleId, { missed: !isRejected })
      return uncheckedOf({ ...invalid, rules, status: isRejected ? 'rejected' : 'unknown', reason: `${whose}${rule.decision.reason}` })
    }
    const gathered = await this.gatherSubmitFacts(asset, subjects.subjectRequest)
    const missing = Object.entries(gathered.missing)
    if (missing.length > 0) {
      trace.stop(gathered.stoppedAt, { missed: true })
      const listed = missing.map(([factName, reason]) => `${factName}（${reason}）`).join('、')
      return uncheckedOf({ ...invalid, rules, status: 'unknown', reason: `提交缺少事实：${listed}` })
    }
    const evidence = [...rules.flatMap(rule => rule.evidence), ...gathered.evidence, ...resolved.objects.flatMap(referenced => referenced.evidence)]
    return {
      outcome: {
        ...invalid,
        rules,
        status: 'valid',
        reason: '',
        notices: [...subjects.notices],
        needsConfirmation: action.confirm,
        // The row stores a referenced object's id: a confirmation fetches it again, and its content never enters the row.
        params: ontologyPlainValue(validated) as OntologyJsonObject,
      },
      action,
      actionFields,
      submitFacts: gathered.facts,
      idempotencyKeyFact: gathered.idempotencyKeyFact,
      factsDigest: factsDigestOf(evidence),
    }
  }

  /** Whether the subject exists, and whether the current user may execute on it and on each object the params reference; `undefined` when all may. */
  private async guardSubjects(action: OntologyActionDeclaration, subjects: OntologyActionSubjects, outcome: OntologyExecutionOutcome): Promise<OntologyExecutionOutcome | undefined> {
    const request = subjects.subjectRequest
    const subjectType = this.runtime.registry.objectTypeOf(action.on)
    let guard: OntologyDecision = accept()
    if (subjectType !== undefined) {
      // A failing provider is not "no such object": only its explicit "none" stops here.
      if ((await request.readObject(subjectType)).absent) {
        return { ...outcome, status: 'invalid', reason: `没有这个${subjectType.label}：${outcome.subjectId}` }
      }
      guard = await request.guardSubject(subjectType)
      subjects.takeNotices(request)
    }
    for (const [referenced, referenceRequest] of subjects.references) {
      if (guard.outcome !== 'accept') break
      guard = await this.runtime.queryRunner.guardReference(referenced, referenceRequest, request, subjectType)
      subjects.takeNotices(referenceRequest)
    }
    if (guard.outcome === 'accept') return undefined
    // A failed guard carries its reason only: no required rule and no evidence, which would leak the object's content.
    return { ...outcome, status: guard.outcome === 'reject' ? 'forbidden' : 'unknown', reason: guard.reason }
  }

  /**
   * Judge the rules the action requires, one by one.
   * @returns each conclusion with whom it judged: empty for the subject, `包裹 P-2：` for an object the params reference. A rule declared on a referenced type is judged once per object of that type.
   */
  private async evaluateRequiredRules(
    actionId: string,
    action: OntologyActionDeclaration,
    subjects: OntologyActionSubjects,
    trace: OntologyRunTrace,
  ): Promise<(readonly [string, OntologyRuleEvaluation])[]> {
    const registry = this.runtime.registry
    const referencedTypeIds = new Set([...this.runtime.queryRunner.entryReferences(actionId).values()].map(reference => reference.objectType.assetId))
    const judged: (readonly [string, OntologyRuleEvaluation])[] = []
    for (const requiredRule of action.requires) {
      const ruleAsset = registry.assetOf(requiredRule)
      // An unregistered rule cannot be judged: the empty id judges to unknown, and the action does not go through.
      const ruleId = ruleAsset?.assetId ?? ''
      const ruleDeclaration = ruleAsset?.declaration.kind === 'rule' ? ruleAsset.declaration : undefined
      const judgedType = ruleDeclaration === undefined ? undefined : registry.objectTypeOf(ruleDeclaration.on)
      const targets: [string, OntologyQueryRequest][] = subjects.references
        .filter(([referenced]) => referenced.objectType === judgedType)
        .map(([referenced, referenceRequest]) => [`${referenced.words}：`, referenceRequest])
      // A type that is neither the subject's nor in the params was already reported by the checks; the subject is judged, not skipped.
      if (ruleDeclaration?.on === action.on || judgedType === undefined || !referencedTypeIds.has(judgedType.assetId)) targets.unshift(['', subjects.subjectRequest])
      for (const [whose, request] of targets) {
        const evaluation = await request.evaluateRule(ruleId)
        judged.push([whose, evaluation])
        // A conclusion an upstream rule reached for it does not count as judging it.
        if (evaluation.decidedBy === ruleId) trace.add(actionId, 'requires', ruleId, ontologyDecisionStepOutcome(evaluation.decision))
        subjects.takeNotices(request)
      }
    }
    return judged
  }

  private async gatherSubmitFacts(action: OntologyAsset, request: OntologyQueryRequest): Promise<OntologySubmitFacts> {
    const gathered = new OntologyGatheredFacts()
    let idempotencyKeyFact: string | undefined
    for (const source of bindOntologyFacts(this.runtime.registry, action)) {
      if (source.kind === 'idempotency_key') {
        idempotencyKeyFact = source.key
        continue
      }
      gathered.take(source, source.kind === 'gateway' ? this.gatewayFact(source.refId) : await request.fetchFact(source, action.assetId))
    }
    return { facts: gathered.facts, missing: gathered.missing, evidence: gathered.evidence, idempotencyKeyFact, stoppedAt: gathered.hasMissing ? gathered.stoppedAt(action.assetId) : '' }
  }

  private gatewayFact(gatewayId: string): OntologyFetchedFact {
    const gateway = this.runtime.gateways.get(gatewayId)
    return gateway === undefined
      ? { found: false, value: undefined, reason: '没有这个业务接口', evidence: [], absent: false, missingRoots: {}, stoppedAt: gatewayId }
      : { found: true, value: gateway, reason: '', evidence: [], absent: false, missingRoots: {}, stoppedAt: '' }
  }

  /** Call the submit function once and write its ending to the row, which must already be `submitting`. */
  private async commit(store: OntologyExecutionStore, entry: OntologyExecutionEntry, check: OntologyExecutionCheck): Promise<OntologyExecutionOutcome> {
    const executionId = entry.executionId
    const facts = check.idempotencyKeyFact === undefined ? check.submitFacts : { ...check.submitFacts, [check.idempotencyKeyFact]: executionId }
    const settle = async (ending: OntologyExecutionStatus, written: { error?: string; receiptJson?: string }): Promise<OntologyExecutionOutcome> =>
      (await moveExecution(store, executionId, 'submitting', ending, written))[0]
    let settled: OntologyExecutionOutcome
    try {
      const receipt = receiptReturned(await check.action?.submit(check.actionFields, facts))
      settled = receipt === undefined
        ? await settle('uncertain', { error: '提交函数没有交回回执' })
        : await settle('succeeded', { receiptJson: sortedKeysJson({ ref: receipt.ref, summary: receipt.summary, changes: [...(receipt.changes ?? [])] }) })
    } catch (error) {
      if (error instanceof OntologySubmitRefused) {
        settled = await settle('failed', { error: error.message })
      } else {
        const errorName = error instanceof Error ? error.name : typeof error
        // No stack and no message: a business system's error may hold business data.
        this.log?.error(`lyteboat ontology: action ${entry.actionId} execution ${executionId} submit raised ${errorName} at ${ontologyRaiseSite(error)}`)
        settled = await settle('uncertain', { error: errorName })
      }
    }
    return { ...settled, rules: check.outcome.rules }
  }
}
