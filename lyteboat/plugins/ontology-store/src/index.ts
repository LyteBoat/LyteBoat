/**
 * @lyteboat/ontology-store — the ontology's tables, behind two services:
 * `ontologyStore` (this module: the execution ledger, one row per submit) and
 * `ontologyStoreRuns` (`./runs`: the run log of executions and queries). Every
 * query on the ontology's tables is in this package; table types do not leave
 * it. The service creates and migrates its tables when it starts, and fails
 * to start when it cannot: every process that mounts it writes them. An agent
 * without this row can only validate: its `submit` returns `disabled`.
 * @module @lyteboat/ontology-store
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { Kysely } from 'kysely'
import type { OntologyExecutionStore } from '@lyteboat/contracts/ontology'
import type {} from '@lyteboat/datasource-sql'
import { ONTOLOGY_TABLES_OWNER, ontologyMigrations } from './ontology-migrations.ts'
import { ontologyTables, type OntologyTables } from './ontology-tables.ts'
import { SqlOntologyExecutionStore } from './sql-ontology-execution-store.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    ontologyStore: OntologyStoreService
  }
}

/** Host service: the execution ledger, read and written per agent, and the handle the package's other service shares. */
export default class OntologyStoreService extends Service {
  static inject = ['datasourceSql']
  private db: Kysely<OntologyTables> | undefined

  constructor(ctx: Context) {
    super(ctx, 'ontologyStore')
  }

  async [Service.init](): Promise<void> {
    const opened = await this.ctx.datasourceSql.open<OntologyTables>({ name: ONTOLOGY_TABLES_OWNER, migrations: ontologyMigrations, mode: 'migrate' })
    if (opened.state !== 'ready') throw new Error(`lyteboat ontology store: the ontology's tables are not usable: ${opened.message}`)
    this.db = opened.db
  }

  /**
   * The handle the package's other service shares; it reaches it through this key, which the package does not export.
   * @returns the handle on the ontology's tables.
   * @throws before the service has started.
   */
  [ontologyTables](): Kysely<OntologyTables> {
    if (this.db === undefined) throw new Error('lyteboat ontology store: the ontology\'s tables are not opened yet')
    return this.db
  }

  /**
   * One agent's ledger.
   * @param agentId - the agent whose executions it reads and writes.
   * @returns the store.
   * @throws when `agentId` is empty.
   */
  executionsOf(agentId: string): OntologyExecutionStore {
    return new SqlOntologyExecutionStore(this[ontologyTables](), agentId)
  }

  /** @returns the DDL of the ontology's tables, for a database account that may not create them; it reads no database. */
  exportDdl(): Promise<string> {
    return this.ctx.datasourceSql.exportDdl(ONTOLOGY_TABLES_OWNER, ontologyMigrations)
  }
}
