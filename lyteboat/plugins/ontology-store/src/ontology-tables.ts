/**
 * The ontology's tables as Kysely reads and writes them. Times are epoch
 * milliseconds, a flag is 0 or 1 (no dialect binds a boolean the same way),
 * and JSON is text the store never reads into. Absent text is the empty
 * string, never null. These types stay inside the package, and so does
 * {@link ontologyTables}, the key the `ontologyStore` service keeps its handle
 * on them under.
 * @module @lyteboat/ontology-store/ontology-tables
 */

/** One execution in the ledger, from its submit to its final state. */
export interface OntologyExecutionsTable {
  agent_id: string
  execution_id: string
  request_key: string
  fingerprint: string
  action_id: string
  subject_id: string
  params_json: string
  status: string
  facts_digest: string
  graph_version: string
  session_id: string
  user_id: string
  receipt_json: string
  error: string
  created_at: number
  updated_at: number
}

/** One distinct route through the graph. */
export interface OntologyRunPathsTable {
  path_key: string
  domain: string
  entry_id: string
  check_outcome: string
  stopped_at: string
  steps_json: string
}

/** One engine call; a row is never updated. */
export interface OntologyRunsTable {
  agent_id: string
  run_id: string
  source: string
  event: string
  execution_id: string
  applied: number
  domain: string
  subject_id: string
  attempt_key: string
  path_key: string
  reasons_json: string
  graph_version: string
  session_id: string
  created_at: number
}

/** Every table of the ontology. */
export interface OntologyTables {
  ontology_executions: OntologyExecutionsTable
  ontology_run_paths: OntologyRunPathsTable
  ontology_runs: OntologyRunsTable
}

/** The key the `ontologyStore` service keeps its handle under, for the package's other service. */
export const ontologyTables: unique symbol = Symbol('lyteboat.ontologyStore.tables')
