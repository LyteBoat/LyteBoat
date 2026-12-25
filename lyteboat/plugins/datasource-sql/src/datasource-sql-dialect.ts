/**
 * What an owner of tables asks of the SQL datasource ({@link DatasourceSql}),
 * and what one dialect implements ({@link DatasourceSqlDialect}). The
 * `datasourceSql` service hands every call to the implementation of the
 * deployment's dialect, so a second dialect is a second implementation.
 * @module @lyteboat/datasource-sql/datasource-sql-dialect
 */

import type { Insertable, Kysely, SelectQueryBuilder, Transaction } from 'kysely'

/** One step of an owner's schema: it creates one table with its indexes, or adds one column, and is never changed once released. */
export interface DatasourceSqlMigration {
  up(db: Kysely<unknown>): Promise<void>
}

/** An owner's migrations by name; they run in the order of their names (`0001`, `0002`, …). */
export type DatasourceSqlMigrations = Readonly<Record<string, DatasourceSqlMigration>>

/**
 * How an owner opens the database: `migrate` creates the database when there
 * is none and brings the owner's tables up to its migrations; `existing`
 * never creates and never migrates, and reports what it found.
 */
export type DatasourceSqlOpenMode = 'migrate' | 'existing'

/** What an owner opens. */
export interface DatasourceSqlOpenRequest {
  /** The owner's name (`[a-z][a-z0-9_]*`); its applied migrations are recorded in `lyteboat_<name>_migration`. */
  name: string
  migrations: DatasourceSqlMigrations
  mode: DatasourceSqlOpenMode
}

/**
 * What an `open` found. `ready`: the owner's tables are at its last migration
 * and can be written. Otherwise there is no handle: `missing` (no database,
 * or the owner never migrated it), `older` (migrations of the owner are not
 * applied yet), `newer` (a migration is applied that the owner does not have),
 * `read_only` (the database cannot be written).
 */
export type DatasourceSqlOpened<Tables> =
  | { state: 'ready'; db: Kysely<Tables>; /** The last migration applied. */ version: string }
  | { state: 'missing' | 'older' | 'newer' | 'read_only'; message: string }

/** One insert-or-update of one row. */
export interface DatasourceSqlUpsert<Tables, Table extends keyof Tables & string> {
  table: Table
  row: Insertable<Tables[Table]>
  /** The columns of the primary key or unique constraint that tell whether the row is there. */
  key: readonly (keyof Tables[Table] & string)[]
  /** The columns a row that is there takes from `row`; empty leaves it as it is. */
  update: readonly (keyof Tables[Table] & string)[]
}

/** How one row is taken so that no other process takes it too. */
export interface DatasourceSqlClaim<Tables, Table extends keyof Tables, Row, Claimed> {
  /**
   * @param trx - the claim's transaction.
   * @returns the query whose first row is the one to take, or undefined when nothing can be taken.
   */
  candidate(trx: Kysely<Tables>): Promise<SelectQueryBuilder<Tables, Table, Row> | undefined>
  /**
   * Mark the row as taken, so the candidate query no longer returns it.
   * @param trx - the claim's transaction.
   * @param row - the row the candidate query returned.
   * @returns what the claim answers.
   */
  mark(trx: Kysely<Tables>, row: Row): Promise<Claimed>
}

/** The `datasourceSql` service. */
export interface DatasourceSql {
  /**
   * Open the database for one owner of tables. Every transaction on the handle
   * takes the write lock when it begins, and waits for the lock without
   * blocking the process.
   * @param request - the owner, its migrations, and whether it may create and migrate.
   * @returns the handle when the owner's tables are ready, else what stands in the way.
   * @throws in `migrate` mode, when the tables are newer than the migrations or the database cannot be written.
   */
  open<Tables>(request: DatasourceSqlOpenRequest): Promise<DatasourceSqlOpened<Tables>>
  /**
   * Insert a row, or update the row that already has its key.
   * @param db - the handle, or a transaction on it.
   * @param upsert - the table, the row, its key, and what an existing row takes.
   * @returns true when the row was inserted, false when a row with the key was there.
   */
  upsert<Tables, Table extends keyof Tables & string>(db: Kysely<Tables> | Transaction<Tables>, upsert: DatasourceSqlUpsert<NoInfer<Tables>, Table>): Promise<boolean>
  /**
   * Take one row in one transaction, so that of several processes asking at once each gets another row.
   * @param db - the handle, or a transaction on it.
   * @param claim - which row, and how it is marked.
   * @returns what `mark` returned, or undefined when there was no row.
   */
  claimOne<Tables, Table extends keyof Tables, Row, Claimed>(db: Kysely<Tables> | Transaction<Tables>, claim: DatasourceSqlClaim<NoInfer<Tables>, Table, Row, Claimed>): Promise<Claimed | undefined>
  /**
   * @param name - the owner's name.
   * @param migrations - its migrations.
   * @returns the statements the migrations run on an empty database, in order, without running them.
   */
  exportDdl(name: string, migrations: DatasourceSqlMigrations): Promise<string>
}

/** One dialect's implementation of the service, with the connections it holds. */
export interface DatasourceSqlDialect extends DatasourceSql {
  /** Close every connection it opened. */
  close(): void
}
