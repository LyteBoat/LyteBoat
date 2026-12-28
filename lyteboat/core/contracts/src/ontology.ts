/**
 * What the ontology's packages exchange: the names of the three ontology tools,
 * the compiled graph as plain data, a check's finding, the result an execution
 * returns to the model and to a confirming page, the execution ledger and the
 * run log with the stores that keep them, and the metadata a tool result
 * carries for a page. The engine is `@lyteboat/ontology`; the stores are
 * `@lyteboat/ontology-store`. Results the model reads keep the snake_case keys
 * the catalog and the `next` texts name. Types and constants; no runtime
 * behavior.
 * @module @lyteboat/contracts/ontology
 */

import type { JsonValue } from './index.ts'

/** The tool that searches entries by a business word. */
export const ONTOLOGY_DISCOVER_TOOL_NAME = 'ontology_discover'

/** The read-only tool: an object, a link, a calculation, a rule, a business dictionary entry, or objects by name. */
export const ONTOLOGY_QUERY_TOOL_NAME = 'ontology_query'

/** The tool that validates, submits, reads, and cancels an action's execution. */
export const ONTOLOGY_EXECUTE_TOOL_NAME = 'ontology_execute'

/** Where the `lyteboat:ontology` system prompt section (the domain catalog and its usage) sits: before `lyteboat:skills` at 450. */
export const LYTEBOAT_ONTOLOGY_SECTION_ORDER = 440

/** The card action a page answers by calling the confirm or the cancel route, and its two decisions. */
export const ONTOLOGY_EXECUTION_DECISION_ACTION = 'ontologyExecutionDecision'
export const ONTOLOGY_EXECUTION_DECISION_CONFIRM = 'confirm'
export const ONTOLOGY_EXECUTION_DECISION_CANCEL = 'cancel'

/** The kinds of a declared asset. */
export const ONTOLOGY_ASSET_KINDS = ['object', 'business_dictionary', 'calculation', 'rule', 'action', 'provider', 'gateway'] as const

/** One of {@link ONTOLOGY_ASSET_KINDS}. */
export type OntologyAssetKind = typeof ONTOLOGY_ASSET_KINDS[number]

/** A graph node's kind: an asset kind, a link of an object, or a test the code graph found. */
export type OntologyNodeKind = OntologyAssetKind | 'link' | 'test'

/** The edges the engine draws. A node or an edge stores its kind as a string, so another module may add its own. */
export const ONTOLOGY_EDGE_KINDS = ['applies_to', 'requires', 'reads', 'has_link', 'links_to', 'serves', 'submits_to', 'covers'] as const

/** One of {@link ONTOLOGY_EDGE_KINDS}. */
export type OntologyEdgeKind = typeof ONTOLOGY_EDGE_KINDS[number]

/** Whether an edge was declared or found by scanning the code. */
export type OntologyEdgeProvenance = 'declared' | 'scanned'

/** A domain: its directory's name, with the label and description its root module declares. */
export interface OntologyDomainData {
  name: string
  description: string
  label: string
}

/**
 * A business node of the graph. An asset's node id is its asset id
 * (`domain.name`); a link's is `objectId.linkName`; a test's is its code node
 * id. `detail` holds what each kind adds: an action's `fields`, a rule's or a
 * calculation's merged `inputs`, `guard`, `internal`, `findable`, a business
 * dictionary's value.
 */
export interface OntologyGraphNodeData {
  nodeId: string
  kind: string
  domain: string
  name: string
  label: string
  aliases: readonly string[]
  description: string
  /** The node's symbol in the code graph; empty when the code was not scanned. */
  codeNodeId: string
  codeKind: string
  /** Relative to the ontology root, so one version compiles the same on every machine. */
  filePath: string
  startLine: number
  endLine: number
  detail: Readonly<Record<string, JsonValue>>
}

/** A directed edge between two business nodes. */
export interface OntologyGraphEdgeData {
  sourceId: string
  targetId: string
  kind: string
  provenance: OntologyEdgeProvenance
  line: number
}

/** A check's finding. An error refuses the load; a warning only tells. `hint` says how to fix it. */
export interface OntologyIssue {
  /** `E000`–`E011`, `W101`–`W105`. */
  code: string
  severity: 'error' | 'warning'
  message: string
  nodeId: string
  filePath: string
  line: number
  hint: string
}

/** The states of an execution. The first seven appear only in results; the last seven are written to the ledger. */
export const ONTOLOGY_EXECUTION_STATUSES = [
  'invalid', 'missing_input', 'forbidden', 'rejected', 'unknown', 'valid', 'disabled',
  'pending_confirmation', 'submitting', 'succeeded', 'failed', 'uncertain', 'expired', 'cancelled',
] as const

/** One of {@link ONTOLOGY_EXECUTION_STATUSES}. */
export type OntologyExecutionStatus = typeof ONTOLOGY_EXECUTION_STATUSES[number]

/** Which call a result came from. */
export type OntologyExecutionMode = 'validate' | 'submit' | 'cancel'

/** One input that is missing or wrong; `name` is its path (`lines.0.sku`). */
export interface OntologyParamError {
  name: string
  message: string
}

/** One rule's conclusion in an execution's result, with the object it judged and the facts it lacked. */
export interface OntologyRuleResult {
  rule_id: string
  subject_id: string
  status: 'accept' | 'reject' | 'unknown'
  reason: string
  missing: readonly string[]
}

/** The receipt of an action that went through. */
export interface OntologyReceiptData {
  ref: string
  summary: string
  changes: readonly string[]
}

/**
 * What `ontology_execute`, the confirm route, the cancel route, and the status
 * route return, in this key order. `next` tells the model its next step.
 */
export interface OntologyExecutionResult {
  action: string
  subject_id: string
  /** Ids where a field references an object, never the object's content. */
  params: { [key: string]: JsonValue }
  /** An {@link OntologyExecutionMode}; a mode the caller wrote that is none of them is kept as written. */
  mode: string
  status: OntologyExecutionStatus
  reason: string
  next: string
  notices: readonly string[]
  param_errors: readonly OntologyParamError[]
  rules: readonly OntologyRuleResult[]
  missing: readonly string[]
  evidence: readonly { [key: string]: JsonValue }[]
  needs_confirmation: boolean
  execution_id: string
  receipt: OntologyReceiptData | null
}

/** An execution that waits for its user, as a page shows it before the user confirms. A type, so it is JSON and rides a tool result's meta. */
export type OntologyPendingConfirmation = {
  executionId: string
  action: string
  actionLabel: string
  subjectId: string
  /** What a confirmation submits. */
  params: { [key: string]: JsonValue }
  notices: string[]
}

/** The ontology's part of a tool result's `meta.lyteboat`: read by pages, never by the model. */
export interface LyteboatOntologyToolMeta {
  /** Present when `ontology_execute` returned `pending_confirmation`. */
  pendingConfirmation?: OntologyPendingConfirmation
}

/**
 * One execution in the ledger, from its submit to its final state. Storage
 * compares `status` and never reads into `paramsJson`, which holds the
 * submitted params, the rules' notices, and the actor's context.
 */
export interface OntologyExecutionEntry {
  executionId: string
  requestKey: string
  fingerprint: string
  agentId: string
  actionId: string
  subjectId: string
  paramsJson: string
  status: string
  factsDigest: string
  graphVersion: string
  sessionId: string
  userId: string
  /** Epoch milliseconds. */
  createdAt: number
  updatedAt: number
  receiptJson: string
  error: string
}

/** What a transition may write besides the status; an absent key keeps the stored value. */
export interface OntologyExecutionTransition {
  updatedAt: number
  receiptJson?: string
  error?: string
  factsDigest?: string
  graphVersion?: string
  requestKey?: string
  paramsJson?: string
}

/** The ledger of one agent's executions, one row per submit. */
export interface OntologyExecutionStore {
  /**
   * Insert an execution.
   * @param entry - the execution to insert.
   * @returns the stored row of `entry.requestKey`: the existing one when the key was taken, which the caller tells by its `executionId`.
   * @throws when `executionId` belongs to another request key.
   */
  createExecution(entry: OntologyExecutionEntry): Promise<OntologyExecutionEntry>
  /** @returns the execution, or `undefined`. */
  getExecution(executionId: string): Promise<OntologyExecutionEntry | undefined>
  /** @returns the execution of a request key, or `undefined`. */
  getExecutionByRequestKey(requestKey: string): Promise<OntologyExecutionEntry | undefined>
  /** @returns the executions of a fingerprint whose status is one of `statuses`, newest first. */
  findExecutionsByFingerprint(fingerprint: string, statuses: readonly string[]): Promise<OntologyExecutionEntry[]>
  /**
   * Move an execution from one status to another.
   * @returns whether it moved: of concurrent calls with one `fromStatus` exactly one returns true; false too when the new request key is taken.
   */
  transitionExecution(executionId: string, fromStatus: string, toStatus: string, transition: OntologyExecutionTransition): Promise<boolean>
}

/** Who made an engine call: an execution, the model's query tool, or the agent's own code. */
export type OntologyRunSource = 'execute' | 'query' | 'code'

/** The engine entry a run came through. */
export type OntologyRunEvent = 'validate' | 'submit' | 'confirm' | 'query'

/** What one engine call found. The first four belong to executions (`''`: not checked), the rest to queries. */
export type OntologyRunCheckOutcome = '' | 'passed' | 'refused' | 'missed' | 'answered' | 'not_found' | 'forbidden' | 'error'

/**
 * One distinct route through the graph, shared by every run that took it.
 * `pathKey` hashes the other fields; `stepsJson` lists the lines walked,
 * sorted, each `[sourceId, kind, targetId, outcome]`.
 */
export interface OntologyRunPathEntry {
  pathKey: string
  domain: string
  entryId: string
  checkOutcome: string
  /** The definition the run stopped at; empty when it went through. */
  stoppedAt: string
  stepsJson: string
}

/** One engine call. Rows are never updated. */
export interface OntologyRunEntry {
  agentId: string
  runId: string
  source: string
  event: string
  /** The ledger's execution id; empty when there is none. */
  executionId: string
  /** Whether this call changed the ledger. */
  applied: boolean
  domain: string
  subjectId: string
  /** A hash of session, action, and subject; empty for a query. */
  attemptKey: string
  pathKey: string
  reasonsJson: string
  graphVersion: string
  sessionId: string
  /** Epoch milliseconds. */
  createdAt: number
}

/** How many executions took the route `pathKey` and stand at `status` now: `''` never submitted, `null` when the ledger row is gone. */
export interface OntologyRunExecutionCount {
  status: string | null
  pathKey: string
  count: number
}

/** The run that stands for one execution or one query, with its ledger row if any. */
export interface OntologyRunRecentEntry {
  run: OntologyRunEntry
  status: string | null
  error: string
}

/** Which recent executions a listing covers. */
export interface OntologyRunRecentQuery {
  domain: string
  since: number
  pathKeys: readonly string[]
  limit: number
  /** Only executions whose ledger status is one of these. */
  statuses?: readonly string[]
}

/**
 * The log of executions and queries, counted over a time window and read
 * across agents. A row is one call and is never changed; "one execution" is
 * merged at read time: a submitted one is one ledger id, an unsubmitted one is
 * one session doing one action to one object and stopping at one place.
 */
export interface OntologyRunStore {
  /** Append one run, and its path when the store has not seen it. */
  appendRun(run: OntologyRunEntry, path: OntologyRunPathEntry): Promise<void>
  /** @returns every path a domain has seen. */
  listPaths(domain: string): Promise<OntologyRunPathEntry[]>
  /** @returns the executions since `since`, grouped by the ledger's status now and the path taken. */
  countExecutions(domain: string, since: number): Promise<OntologyRunExecutionCount[]>
  /** @returns the queries since `since`: path key to count. */
  countQueries(domain: string, since: number): Promise<Readonly<Record<string, number>>>
  /** @returns the latest executions on these paths, newest first, merged as {@link OntologyRunStore.countExecutions} merges. */
  listRecentExecutions(recentQuery: OntologyRunRecentQuery): Promise<OntologyRunRecentEntry[]>
  /** @returns the latest queries on these paths, newest first. */
  listRecentQueries(recentQuery: Omit<OntologyRunRecentQuery, 'statuses'>): Promise<OntologyRunRecentEntry[]>
  /** Delete the oldest runs before `cutoff`, about `limit` rows; paths stay. @returns how many rows went. */
  deleteRunsBefore(cutoff: number, limit: number): Promise<number>
}
