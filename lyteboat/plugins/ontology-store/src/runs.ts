/**
 * The `ontologyStoreRuns` service: the run log. One row per engine call,
 * never updated; read across agents, counted over a time window.
 * @module @lyteboat/ontology-store/runs
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { OntologyRunStore } from '@lyteboat/contracts/ontology'
import type {} from '@lyteboat/datasource-sql'

declare module '@deepseek-ai/cordis' {
  interface Context {
    ontologyStoreRuns: OntologyStoreRunsService
  }
}

/** Host service: the run log. */
export default class OntologyStoreRunsService extends Service {
  static inject = ['datasourceSql']

  constructor(ctx: Context) {
    super(ctx, 'ontologyStoreRuns')
  }

  /** @returns the run log's store. */
  runs(): OntologyRunStore {
    throw new Error('@lyteboat/ontology-store: runs is not implemented')
  }
}
