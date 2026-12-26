/**
 * @lyteboat/ontology-store — the ontology's tables, behind two services:
 * `ontologyStore` (this module: the execution ledger, one row per submit) and
 * `ontologyStoreRuns` (`./runs`: the run log of executions and queries). Every
 * query on the ontology's tables is in this package; table types do not leave
 * it. An agent without this row can only validate: its `submit` returns
 * `disabled`.
 * @module @lyteboat/ontology-store
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { OntologyExecutionStore } from '@lyteboat/contracts/ontology'
import type {} from '@lyteboat/datasource-sql'

declare module '@deepseek-ai/cordis' {
  interface Context {
    ontologyStore: OntologyStoreService
  }
}

/** Host service: the execution ledger, read and written per agent. */
export default class OntologyStoreService extends Service {
  static inject = ['datasourceSql']

  constructor(ctx: Context) {
    super(ctx, 'ontologyStore')
  }

  /**
   * One agent's ledger.
   * @param agentId - the agent whose executions it reads and writes.
   * @returns the store.
   */
  executionsOf(agentId: string): OntologyExecutionStore {
    throw new Error(`@lyteboat/ontology-store: executionsOf is not implemented (${agentId})`)
  }
}
