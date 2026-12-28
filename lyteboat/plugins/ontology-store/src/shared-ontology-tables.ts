/**
 * How the package's other service reaches the handle on the ontology's tables
 * that the `ontologyStore` service opens when it starts.
 * @module @lyteboat/ontology-store/shared-ontology-tables
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Kysely } from 'kysely'
import OntologyStoreService from './index.ts'
import { ontologyTables, type OntologyTables } from './ontology-tables.ts'

/**
 * @param ctx - the context of a service that injects `ontologyStore`.
 * @returns the handle of the mounted `ontologyStore`.
 * @throws when `ontologyStore` is another implementation, which has no handle to share.
 */
export function sharedOntologyTables(ctx: Context): Kysely<OntologyTables> {
  const store = ctx.ontologyStore
  if (!(store instanceof OntologyStoreService)) throw new Error('lyteboat ontology store: ontologyStoreRuns runs on this package\'s ontologyStore; mount @lyteboat/ontology-store before it')
  return store[ontologyTables]()
}
