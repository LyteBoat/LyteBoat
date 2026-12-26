/**
 * An agent's entry to query the ontology: read an object, read a link,
 * compute a calculation, judge a rule, seeing only the domains the agent
 * names. The query tool hands the model's arguments to it, and the agent's
 * own code calls it directly; both get the same kind of result, an object
 * with a `status`. Guard rules are judged for both; internal nodes are hidden
 * only from the one built for the model.
 *
 * The result's keys, their order, and the Chinese reasons are the reference
 * implementation's (`ontology_agent_query.py`): the model reads them.
 * @module @lyteboat/ontology/ontology-agent-query
 */

import type { JsonValue } from '@lyteboat/contracts'
import type { OntologyGraphNodeData, OntologyRunCheckOutcome, OntologyRunSource } from '@lyteboat/contracts/ontology'
import type { OntologyActor } from './ontology-actor.ts'
import { ONTOLOGY_CALLER_PARAMS_NAME } from './ontology-fact-binding.ts'
import { isOntologyNodeInternal, ONTOLOGY_NODE_KIND_LINK } from './ontology-graph.ts'
import type { OntologyGraph } from './ontology-graph.ts'
import { OntologyInternalNames } from './ontology-internal-names.ts'
import { ontologyPlainValue } from './ontology-query-results.ts'
import type { OntologyObjectSearch, OntologyPlainObject } from './ontology-query-results.ts'
import type { OntologyQueryRunner } from './ontology-query-runner.ts'
import { OntologyRunCall, OntologyRunRecorder } from './ontology-run-recorder.ts'
import type { OntologyRunTrace } from './ontology-run-trace.ts'

export const ONTOLOGY_STATUS_INVALID = 'invalid'
export const ONTOLOGY_STATUS_FOUND = 'found'
export const ONTOLOGY_STATUS_NOT_FOUND = 'not_found'
const ONTOLOGY_STATUS_KNOWN = 'known'
export const ONTOLOGY_STATUS_UNKNOWN = 'unknown'
export const ONTOLOGY_STATUS_FORBIDDEN = 'forbidden'
const UNANSWERED_STATUSES: readonly JsonValue[] = [ONTOLOGY_STATUS_INVALID, ONTOLOGY_STATUS_NOT_FOUND, ONTOLOGY_STATUS_UNKNOWN]
/** How many fields besides the number a candidate found by name carries: enough to tell which one it is; the whole object is read by its number. */
const ONTOLOGY_FIND_CANDIDATE_FIELD_LIMIT = 4

/** The compiled ontology an agent queries: its graph and the runner over its registry. */
export interface OntologyQueryRuntime {
  readonly graph: OntologyGraph
  readonly queryRunner: OntologyQueryRunner
}

/** What one query asks. */
interface OntologyAgentQueryRequest {
  /** The number, in the business, of the object the entry belongs to; left out for a business dictionary entry and for a search by name. */
  subjectId?: string
  /** The inputs of a calculation or a rule. Validated here: the tool hands the model's value on as it came. */
  params?: unknown
  /** The current user; without one, a rule, a calculation, or a guard rule that needs it is `unknown`. */
  actor?: OntologyActor
  /** The name a user says: with an object as the target, objects are found by name. */
  find?: string
}

/**
 * A result that says the arguments are wrong.
 * @param reason - what is wrong.
 * @returns `{ status: 'invalid', reason }`.
 */
function ontologyInvalidResult(reason: string): OntologyPlainObject {
  return { status: ONTOLOGY_STATUS_INVALID, reason }
}

/**
 * @param found - whether something was found.
 * @returns `found` or `not_found`.
 */
function ontologyFoundStatus(found: boolean): string {
  return found ? ONTOLOGY_STATUS_FOUND : ONTOLOGY_STATUS_NOT_FOUND
}

/** The caller's inputs were wrong: nothing was computed or judged, and the caller fixes them by `param_errors`. */
function illegalParamsResult(reason: JsonValue, paramErrors: JsonValue): OntologyPlainObject {
  return { ...ontologyInvalidResult(typeof reason === 'string' ? reason : ''), param_errors: paramErrors }
}

/** A guard rule did not pass: the reason only, and nothing of the object. */
function forbiddenResult(kind: string, reason: JsonValue): OntologyPlainObject {
  return { kind, status: ONTOLOGY_STATUS_FORBIDDEN, reason }
}

/**
 * When inputs are missing, the `unknown` result carries `param_errors` at its
 * end: with them the caller asks the user; an `unknown` without them is data
 * that was not fetched.
 */
function withLackingParams(result: OntologyPlainObject, lackingErrors: JsonValue): OntologyPlainObject {
  return Array.isArray(lackingErrors) && lackingErrors.length > 0 ? { ...result, param_errors: lackingErrors } : result
}

function isFilled(plain: JsonValue | undefined): boolean {
  return Array.isArray(plain) ? plain.length > 0 : plain === true
}

function without(plain: OntologyPlainObject, keys: readonly string[]): OntologyPlainObject {
  return Object.fromEntries(Object.entries(plain).filter(([key]) => !keys.includes(key)))
}

function candidateSummary(candidate: unknown): OntologyPlainObject {
  const plain = ontologyPlainValue(candidate)
  if (typeof plain !== 'object' || plain === null || Array.isArray(plain)) return { id: null }
  const summary: OntologyPlainObject = { id: plain['id'] ?? null }
  for (const [name, fieldValue] of Object.entries(plain)) {
    if (Object.keys(summary).length > ONTOLOGY_FIND_CANDIDATE_FIELD_LIMIT) break
    if (name !== 'id' && (typeof fieldValue === 'string' || typeof fieldValue === 'number' || typeof fieldValue === 'boolean')) summary[name] = fieldValue
  }
  return summary
}

/** A search by name as a result: a candidate carries its number and the first few fields that tell it apart. */
function objectSearchResult(search: OntologyObjectSearch): OntologyPlainObject {
  if (!search.supported) return ontologyInvalidResult(search.reason)
  return {
    kind: 'object',
    status: search.searched ? ontologyFoundStatus(search.candidates.length > 0) : ONTOLOGY_STATUS_UNKNOWN,
    reason: search.reason,
    candidates: search.candidates.map(candidateSummary),
    truncated: search.truncated,
  }
}

/**
 * Which kind of query one was, for the run log. `unknown` and `invalid` mix
 * several things only the trace tells apart: the provider said there is no
 * such object, data was not fetched, and the caller filled something in
 * wrong. The last was not a query, and is not recorded.
 */
function queryOutcomeOf(status: JsonValue | undefined, trace: OntologyRunTrace): OntologyRunCheckOutcome {
  if (status === ONTOLOGY_STATUS_FORBIDDEN) return 'forbidden'
  if (status === undefined || !UNANSWERED_STATUSES.includes(status)) return 'answered'
  if (trace.subjectAbsent) return 'not_found'
  if (trace.missed && trace.stoppedAt !== ONTOLOGY_CALLER_PARAMS_NAME) return 'error'
  return status === ONTOLOGY_STATUS_NOT_FOUND ? 'not_found' : ''
}

function takeQuery(call: OntologyRunCall, result: OntologyPlainObject): void {
  call.outcome = queryOutcomeOf(result['status'], call.trace)
  const reason = result['reason']
  if (call.stoppedAt !== '') call.reasons = [[call.stoppedAt, typeof reason === 'string' ? reason : '']]
}

/**
 * Queries the catalog within the domains an agent names; read-only.
 * `hideInternal`: internal nodes count as not existing and their names do not
 * appear in a result, as the tool for the model is built; the one the agent's
 * own code uses finds internal nodes. `recorder` appends every query to the
 * run log, and nothing is recorded without one; `runSource` is the source the
 * log names.
 */
export class OntologyAgentQuery {
  private readonly recorder: OntologyRunRecorder
  private readonly runSource: OntologyRunSource
  private readonly graph: OntologyGraph
  private readonly runner: OntologyQueryRunner
  private readonly domains: ReadonlySet<string>
  private readonly internalNames: OntologyInternalNames | undefined

  constructor(runtime: OntologyQueryRuntime, domains: readonly string[], queried: { hideInternal?: boolean; recorder?: OntologyRunRecorder; runSource?: OntologyRunSource } = {}) {
    this.recorder = queried.recorder ?? new OntologyRunRecorder(runtime.graph)
    this.runSource = queried.runSource ?? 'code'
    this.graph = runtime.graph
    this.runner = runtime.queryRunner
    this.domains = new Set(domains)
    this.internalNames = queried.hideInternal === true ? new OntologyInternalNames(runtime.graph, this.domains) : undefined
  }

  /**
   * Query one entry of the catalog.
   * @param target - the id of an object, a calculation, a rule, or a business dictionary entry; a link is written `objectId.linkName`.
   * @param queryRequest - the subject, the inputs, the current user, and the name to find by.
   * @returns an object with a `status`. An object and a link: `found`, `not_found`, or `unknown`. A calculation: `known` or `unknown`. A rule: its outcome. A business dictionary entry: `known`, with its `value`. A search by name: `candidates`, with `found`, `not_found`, or `unknown`. `forbidden` with only a `reason` when a guard rule of the subject does not pass. `invalid` when the entry is not in these domains, cannot be queried, or an argument is wrong, with `param_errors` when the inputs are wrong or reference an object that does not exist. Missing required inputs are `unknown`, with their paths in `missing` and `param_errors`; wrong and missing together count as wrong.
   */
  async query(target: string, queryRequest: OntologyAgentQueryRequest = {}): Promise<OntologyPlainObject> {
    const call = new OntologyRunCall(this.runSource, 'query', target, queryRequest.subjectId ?? '', queryRequest.actor?.sessionId ?? '')
    const result = await this.recorder.recording(call, async () => {
      const queried = await this.queryNode(target, queryRequest, call.trace)
      takeQuery(call, queried)
      return queried
    })
    // These two results name only what the caller itself filled in; replacing names in them would give away which node is internal.
    if (this.internalNames === undefined || result['status'] === ONTOLOGY_STATUS_INVALID || Object.hasOwn(result, 'param_errors')) return result
    return this.internalNames.withoutInternalNames(result)
  }

  /**
   * Read the value a business dictionary entry declares, synchronously and as declared. The value is fixed when declared and nothing is fetched, so wiring that cannot await reads it too.
   * @param businessDictionaryId - the entry's id.
   * @returns the declared value.
   * @throws when the id is not in these domains' catalog, or is not a business dictionary entry.
   */
  readBusinessDictionaryValue(businessDictionaryId: string): JsonValue {
    const node = this.visibleNode(businessDictionaryId)
    if (node === undefined) throw new RangeError(`目录里没有业务字典 ${businessDictionaryId || '（没填 business_dictionary_id）'}。ID 分大小写`)
    if (node.kind !== 'business_dictionary') throw new RangeError(`${businessDictionaryId} 是 ${node.kind}，不是业务字典`)
    return node.detail['value'] ?? null
  }

  /** The node this entry sees: in the named domains, and not internal when internal nodes are hidden. */
  private visibleNode(nodeId: string): OntologyGraphNodeData | undefined {
    const node = this.graph.node(nodeId)
    if (node === undefined || !this.domains.has(node.domain)) return undefined
    return this.internalNames !== undefined && isOntologyNodeInternal(node) ? undefined : node
  }

  private async queryNode(target: string, queryRequest: OntologyAgentQueryRequest, trace: OntologyRunTrace): Promise<OntologyPlainObject> {
    const { subjectId = '', params, actor, find = '' } = queryRequest
    const node = this.visibleNode(target)
    if (node === undefined) return ontologyInvalidResult(`目录里没有 ${target || '（没填 target）'}。ID 分大小写，不确定时先搜目录`)
    if (find !== '') {
      if (node.kind !== 'object') return ontologyInvalidResult(`${target} 是 ${node.kind}，find 只能按名称找对象，target 填对象的 ID`)
      return objectSearchResult(await this.runner.findObjects(target, find, actor, { trace }))
    }
    if (node.kind === 'business_dictionary') {
      return { kind: node.kind, status: ONTOLOGY_STATUS_KNOWN, value: node.detail['value'] ?? null, unit: node.detail['unit'] ?? '' }
    }
    if (subjectId === '') return ontologyInvalidResult('要填 subject_id：查的是哪一个对象')
    if (params !== undefined && params !== null && (typeof params !== 'object' || Array.isArray(params))) return ontologyInvalidResult('params 要是一个对象，键是输入的名字')
    switch (node.kind) {
      case 'object':
        return this.readResult(node.kind, without((await this.runner.readObject(target, subjectId, actor, { trace })).toDict(), ['object_type_id', 'object_id']))
      case ONTOLOGY_NODE_KIND_LINK:
        return this.readResult(node.kind, without((await this.runner.readLink(target, subjectId, actor, { trace })).toDict(), ['link_id', 'subject_id']))
      case 'calculation':
        return this.computedResult(node.kind, (await this.runner.compute(target, subjectId, params ?? undefined, actor, { trace })).toDict())
      case 'rule': {
        const [evaluation] = await this.runner.evaluateRules([target], subjectId, params ?? undefined, actor, { trace })
        return evaluation === undefined ? ontologyInvalidResult(`目录里没有 ${target}`) : this.judgedResult(node.kind, evaluation.toDict())
      }
      default:
        // Every other kind of node (an action, a provider, a gateway, a test) is not a query's entry.
        return ontologyInvalidResult(`${target} 是 ${node.kind}，查询只查对象、关系、计算、规则和业务字典${node.kind === 'action' ? '，动作要走办理' : ''}`)
    }
  }

  private readResult(kind: string, read: OntologyPlainObject): OntologyPlainObject {
    if (read['forbidden'] === true) return forbiddenResult(kind, read['reason'] ?? '')
    const found = read['found'] === true
    // A provider that failed is not "no such object": only its saying so is `not_found`.
    const status = found || read['absent'] === true ? ontologyFoundStatus(found) : ONTOLOGY_STATUS_UNKNOWN
    return { kind, status, ...without(read, ['forbidden', 'found', 'absent']) }
  }

  /** The gates a calculation and a rule share: wrong inputs, a referenced object that does not exist, a guard rule that did not pass. */
  private refusedResult(kind: string, answered: OntologyPlainObject): OntologyPlainObject | undefined {
    if (isFilled(answered['param_errors']) && answered['params_lacking'] !== true) return illegalParamsResult(answered['reason'] ?? '', answered['param_errors'] ?? [])
    if (answered['reference_absent'] === true) return ontologyInvalidResult(typeof answered['reason'] === 'string' ? answered['reason'] : '')
    return answered['forbidden'] === true ? forbiddenResult(kind, answered['reason'] ?? '') : undefined
  }

  private computedResult(kind: string, computed: OntologyPlainObject): OntologyPlainObject {
    const refused = this.refusedResult(kind, computed)
    if (refused !== undefined) return refused
    const status = computed['known'] === true ? ONTOLOGY_STATUS_KNOWN : ONTOLOGY_STATUS_UNKNOWN
    const answer = without(computed, ['param_errors', 'params_lacking', 'reference_absent', 'forbidden', 'known', 'calculation_id', 'subject_id'])
    return withLackingParams({ kind, status, ...answer }, computed['param_errors'] ?? [])
  }

  private judgedResult(kind: string, judged: OntologyPlainObject): OntologyPlainObject {
    const refused = this.refusedResult(kind, judged)
    if (refused !== undefined) return refused
    const answer = without(judged, ['param_errors', 'params_lacking', 'reference_absent', 'forbidden', 'rule_id', 'subject_id', 'outcome'])
    return withLackingParams({ kind, status: judged['outcome'] ?? ONTOLOGY_STATUS_UNKNOWN, ...answer }, judged['param_errors'] ?? [])
  }
}
