/**
 * @lyteboat/datasource-sql — the deployment's SQL database behind the
 * `datasourceSql` service. A plugin that owns tables opens the database with
 * its own name and migrations and gets a typed Kysely handle; this package
 * opens the connection, runs each owner's migrations under one lock, and
 * hides what differs between dialects. It knows no table of its own.
 *
 * The database is SQLite through node:sqlite: one file in WAL mode, which
 * several processes of one machine share. Every transaction takes the write
 * lock when it begins, and a process waiting for the lock keeps running.
 * @module @lyteboat/datasource-sql
 */

import { Context, Service } from '@deepseek-ai/cordis'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import z from '@deepseek-ai/schemastery'
import type { Kysely, Transaction } from 'kysely'
import type { DatasourceSql, DatasourceSqlClaim, DatasourceSqlDialect, DatasourceSqlMigrations, DatasourceSqlOpened, DatasourceSqlOpenRequest, DatasourceSqlUpsert } from './datasource-sql-dialect.ts'
import { SqliteDatasource } from './sqlite-datasource.ts'

export type { DatasourceSql, DatasourceSqlClaim, DatasourceSqlMigration, DatasourceSqlMigrations, DatasourceSqlOpened, DatasourceSqlOpenMode, DatasourceSqlOpenRequest, DatasourceSqlUpsert } from './datasource-sql-dialect.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    datasourceSql: DatasourceSql
  }
}

export interface Config {
  /** The SQLite database file; default `$LYTEBOAT_HOME/db/lyteboat.sqlite`. */
  file?: string
  /** How long a statement waits for another process's write lock before it fails; default 5000. */
  lockWaitMs?: number
}

const DEFAULT_LOCK_WAIT_MS = 5000

const Config: z<Config> = z.object({
  file: z.string(),
  lockWaitMs: z.natural().default(DEFAULT_LOCK_WAIT_MS),
})

/** Host service: the deployment's SQL database, opened per owner of tables. */
export default class DatasourceSqlService extends Service implements DatasourceSql {
  // The loader applies a class plugin's static Config, not the module's.
  static Config = Config
  private readonly dialect: DatasourceSqlDialect

  constructor(ctx: Context, datasourceSqlConfig: Config = {}) {
    super(ctx, 'datasourceSql')
    this.dialect = new SqliteDatasource({ file: datasourceSqlConfig.file ?? dshHomePath('db', 'lyteboat.sqlite'), lockWaitMs: datasourceSqlConfig.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS })
    ctx.effect(() => () => { this.dialect.close() }, 'datasource-sql: connections')
  }

  open<Tables>(request: DatasourceSqlOpenRequest): Promise<DatasourceSqlOpened<Tables>> {
    return this.dialect.open<Tables>(request)
  }

  upsert<Tables, Table extends keyof Tables & string>(db: Kysely<Tables> | Transaction<Tables>, upsert: DatasourceSqlUpsert<NoInfer<Tables>, Table>): Promise<boolean> {
    return this.dialect.upsert(db, upsert)
  }

  claimOne<Tables, Table extends keyof Tables, Row, Claimed>(db: Kysely<Tables> | Transaction<Tables>, claim: DatasourceSqlClaim<NoInfer<Tables>, Table, Row, Claimed>): Promise<Claimed | undefined> {
    return this.dialect.claimOne(db, claim)
  }

  exportDdl(name: string, migrations: DatasourceSqlMigrations): Promise<string> {
    return this.dialect.exportDdl(name, migrations)
  }
}
