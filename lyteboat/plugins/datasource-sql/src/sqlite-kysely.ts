/**
 * A Kysely handle on one node:sqlite connection. Every transaction begins
 * with `begin immediate`: a transaction that reads first and writes later
 * fails when another process wrote in between, one that takes the write lock
 * at once never does. Every statement goes through the busy retry, so waiting
 * for the lock never blocks the process for longer than the connection's
 * short busy timeout.
 * @module @lyteboat/datasource-sql/sqlite-kysely
 */

import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { CompiledQuery, Kysely, SqliteDialect, SqliteDriver } from 'kysely'
import type { DatabaseConnection, Driver, QueryResult, SqliteDatabase } from 'kysely'
import { retryWhileSqliteBusy, SQLITE_BUSY_TIMEOUT_MS } from './sqlite-busy-retry.ts'

/** One open SQLite database: the connection and the Kysely handle on it. */
export interface SqliteKyselyConnection {
  raw: DatabaseSync
  kysely: Kysely<unknown>
}

// Kysely's SqliteDatabase is better-sqlite3's interface; node:sqlite takes parameters spread, and
// says whether a statement returns rows by its column list.
function kyselySqliteDatabase(raw: DatabaseSync): SqliteDatabase {
  return {
    close: () => { raw.close() },
    get inTransaction() { return raw.isTransaction },
    prepare: (statementSql) => {
      const statement = raw.prepare(statementSql)
      // Kysely compiles parameters from typed columns; node:sqlite rejects any other value when it binds.
      const bound = (parameters: readonly unknown[]): SQLInputValue[] => parameters as SQLInputValue[]
      return {
        reader: statement.columns().length > 0,
        all: parameters => statement.all(...bound(parameters)),
        run: parameters => statement.run(...bound(parameters)),
        iterate: parameters => statement.iterate(...bound(parameters)),
      }
    },
  }
}

class BusyRetrySqliteConnection implements DatabaseConnection {
  constructor(private readonly connection: DatabaseConnection, private readonly lockWaitMs: number) {}

  executeQuery<R>(compiledQuery: CompiledQuery): Promise<QueryResult<R>> {
    return retryWhileSqliteBusy(() => this.connection.executeQuery<R>(compiledQuery), this.lockWaitMs)
  }

  streamQuery<R>(compiledQuery: CompiledQuery, chunkSize: number): AsyncIterableIterator<QueryResult<R>> {
    return this.connection.streamQuery<R>(compiledQuery, chunkSize)
  }
}

class ImmediateSqliteDriver extends SqliteDriver {
  private retrying: BusyRetrySqliteConnection | undefined

  constructor(database: SqliteDatabase, private readonly lockWaitMs: number) {
    super({ database })
  }

  override async acquireConnection(): Promise<DatabaseConnection> {
    this.retrying ??= new BusyRetrySqliteConnection(await super.acquireConnection(), this.lockWaitMs)
    return this.retrying
  }

  override async beginTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw('begin immediate'))
  }
}

class ImmediateSqliteDialect extends SqliteDialect {
  constructor(private readonly database: SqliteDatabase, private readonly lockWaitMs: number) {
    super({ database })
  }

  override createDriver(): Driver {
    return new ImmediateSqliteDriver(this.database, this.lockWaitMs)
  }
}

/**
 * Open a SQLite file; it is created when it does not exist.
 * @param file - the database file.
 * @param lockWaitMs - how long a statement waits for another connection's lock.
 * @returns the connection and its Kysely handle.
 * @throws when the database stayed locked for `lockWaitMs`; the connection is closed then.
 */
export async function openSqliteKysely(file: string, lockWaitMs: number): Promise<SqliteKyselyConnection> {
  const raw = new DatabaseSync(file, { timeout: SQLITE_BUSY_TIMEOUT_MS })
  try {
    // WAL keeps a commit durable without syncing each one. The setting belongs to the connection, but SQLite reads the database before it takes it, so it waits like any statement while another process has the file to itself.
    await retryWhileSqliteBusy(() => raw.exec('pragma synchronous = normal'), lockWaitMs)
  } catch (error) {
    raw.close()
    throw error
  }
  const kysely = new Kysely<unknown>({ dialect: new ImmediateSqliteDialect(kyselySqliteDatabase(raw), lockWaitMs) })
  return { raw, kysely }
}
