/**
 * The SQLite implementation of the datasource: one node:sqlite connection
 * per owner on one database file in WAL mode. Kysely does not lock
 * migrations on SQLite, so a `migrate` open runs the owner's whole migration
 * in one `begin immediate` transaction: of several processes starting at
 * once, one migrates and the others find the tables there.
 * @module @lyteboat/datasource-sql/sqlite-datasource
 */

import { accessSync, constants, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DummyDriver, Kysely, sql, SqliteAdapter, SqliteIntrospector, SqliteQueryCompiler, type Transaction } from 'kysely'
import { Migrator } from 'kysely/migration'
import type { DatasourceSqlClaim, DatasourceSqlDialect, DatasourceSqlMigrations, DatasourceSqlOpened, DatasourceSqlOpenRequest, DatasourceSqlUpsert } from './datasource-sql-dialect.ts'
import { ownerMigrationTables, readOwnerMigrationState, type OwnerMigrationState } from './migration-state.ts'
import { retryWhileSqliteBusy } from './sqlite-busy-retry.ts'
import { openSqliteKysely, type SqliteKyselyConnection } from './sqlite-kysely.ts'

/** Where the SQLite datasource keeps its database. */
interface SqliteDatasourceSettings {
  /** The database file. */
  file: string
  /** How long a statement waits for another connection's lock. */
  lockWaitMs: number
}

function isWritable(path: string): boolean {
  try {
    accessSync(path, constants.W_OK)
    return true
  } catch {
    // access() throws for every reason the path cannot be written; each of them means "not writable" here.
    return false
  }
}

/** The SQLite datasource. */
export class SqliteDatasource implements DatasourceSqlDialect {
  private readonly connections = new Map<string, SqliteKyselyConnection>()
  /** The opens that still wait for the database, by owner: a second caller joins the first one's. */
  private readonly opening = new Map<string, Promise<SqliteKyselyConnection>>()
  private closed = false

  constructor(private readonly settings: SqliteDatasourceSettings) {}

  async open<Tables>(request: DatasourceSqlOpenRequest): Promise<DatasourceSqlOpened<Tables>> {
    const { file } = this.settings
    ownerMigrationTables(request.name)
    if (request.mode === 'existing' && !existsSync(file)) return { state: 'missing', message: `${file} does not exist` }
    // WAL keeps its -wal and -shm files beside the database, so even a reader needs the directory writable.
    if (existsSync(file) && !(isWritable(file) && isWritable(dirname(file)))) {
      if (request.mode === 'existing') return { state: 'read_only', message: `${file} cannot be written` }
      throw new Error(`lyteboat datasource sql: ${file} cannot be written, so the tables of "${request.name}" cannot be migrated`)
    }
    if (request.mode === 'migrate') mkdirSync(dirname(file), { recursive: true })
    const connection = await this.connection(request.name)
    const state = request.mode === 'migrate'
      ? await this.migrate(connection, request)
      : await readOwnerMigrationState(connection.kysely, request.name, request.migrations)
    if (state.kind === 'none') return { state: 'missing', message: `${file} has no tables of "${request.name}" yet` }
    if (state.kind !== 'current') return { state: state.kind, message: `${file}: ${describeMigrationGap(request.name, state)}` }
    // The connection is untyped; the owner's migrations, now applied, are what makes its tables `Tables`.
    return { state: 'ready', db: connection.kysely as unknown as Kysely<Tables>, version: state.version }
  }

  async upsert<Tables, Table extends keyof Tables & string>(db: Kysely<Tables> | Transaction<Tables>, upsert: DatasourceSqlUpsert<NoInfer<Tables>, Table>): Promise<boolean> {
    const row: Record<string, unknown> = upsert.row
    const columns = Object.keys(row).filter(column => row[column] !== undefined)
    const table = sql.table(upsert.table)
    const assignments = (names: readonly string[]) => names.map(column => sql`${sql.ref(column)} = ${row[column]}`)
    const write = async (trx: Kysely<Tables>): Promise<boolean> => {
      const insert = await sql`insert into ${table} (${sql.join(columns.map(column => sql.ref(column)))}) values (${sql.join(columns.map(column => row[column]))}) on conflict (${sql.join(upsert.key.map(column => sql.ref(column)))}) do nothing`.execute(trx)
      if ((insert.numAffectedRows ?? 0n) > 0n) return true
      if (upsert.update.length > 0) await sql`update ${table} set ${sql.join(assignments(upsert.update))} where ${sql.join(assignments(upsert.key), sql` and `)}`.execute(trx)
      return false
    }
    return db.isTransaction ? write(db) : db.transaction().execute(write)
  }

  async claimOne<Tables, Table extends keyof Tables, Row, Claimed>(db: Kysely<Tables> | Transaction<Tables>, claim: DatasourceSqlClaim<NoInfer<Tables>, Table, Row, Claimed>): Promise<Claimed | undefined> {
    // The transaction holds the database's write lock from its first statement, so no other connection reads the row before it is marked.
    const take = async (trx: Kysely<Tables>): Promise<Claimed | undefined> => {
      const candidate = await claim.candidate(trx)
      const row = await candidate?.limit(1).executeTakeFirst()
      return row === undefined ? undefined : claim.mark(trx, row)
    }
    return db.isTransaction ? take(db) : db.transaction().execute(take)
  }

  async exportDdl(name: string, migrations: DatasourceSqlMigrations): Promise<string> {
    ownerMigrationTables(name)
    const statements: string[] = []
    const compiling = new Kysely<unknown>({
      dialect: {
        createAdapter: () => new SqliteAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: db => new SqliteIntrospector(db),
        createQueryCompiler: () => new SqliteQueryCompiler(),
      },
      log: (event) => { statements.push(`${event.query.sql};`) },
    })
    for (const migration of Object.keys(migrations).sort()) {
      statements.push(`-- ${name} ${migration}`)
      await migrations[migration]?.up(compiling)
    }
    return `${statements.join('\n')}\n`
  }

  close(): void {
    this.closed = true
    for (const connection of this.connections.values()) connection.raw.close()
    this.connections.clear()
  }

  private connection(owner: string): Promise<SqliteKyselyConnection> {
    const open = this.connections.get(owner)
    if (open !== undefined) return Promise.resolve(open)
    const underWay = this.opening.get(owner)
    if (underWay !== undefined) return underWay
    const opening = openSqliteKysely(this.settings.file, this.settings.lockWaitMs).then((connection) => {
      // Closed while this open waited for a lock: nothing would close the connection later.
      if (this.closed) {
        connection.raw.close()
        throw new Error(`lyteboat datasource sql: ${this.settings.file} was closed while the tables of "${owner}" were being opened`)
      }
      this.connections.set(owner, connection)
      return connection
    }).finally(() => { this.opening.delete(owner) })
    this.opening.set(owner, opening)
    return opening
  }

  private async migrate(connection: SqliteKyselyConnection, request: DatasourceSqlOpenRequest): Promise<OwnerMigrationState> {
    const { file, lockWaitMs } = this.settings
    // Switching the journal mode needs the database to itself for a moment; processes starting together collide on it.
    const journal = await retryWhileSqliteBusy(() => connection.raw.prepare('pragma journal_mode = wal').get(), lockWaitMs)
    // SQLite answers the mode the database is in, and keeps the old one without an error where it cannot switch.
    if (journal?.['journal_mode'] !== 'wal') throw new Error(`lyteboat datasource sql: ${file} cannot be switched to WAL mode (its journal mode is ${String(journal?.['journal_mode'])}); processes that share one database file need WAL`)
    return connection.kysely.connection().execute(async (pinned) => {
      await sql`begin immediate`.execute(pinned)
      try {
        const state = await readOwnerMigrationState(pinned, request.name, request.migrations)
        if (state.kind === 'newer') throw new Error(`lyteboat datasource sql: ${file}: ${describeMigrationGap(request.name, state)}; start the build that migrated them, or a later one`)
        if (state.kind !== 'current') await runOwnerMigrations(pinned, request)
        await sql`commit`.execute(pinned)
      } catch (error) {
        await sql`rollback`.execute(pinned)
        throw error
      }
      return readOwnerMigrationState(pinned, request.name, request.migrations)
    })
  }
}

function describeMigrationGap(owner: string, state: Extract<OwnerMigrationState, { kind: 'older' | 'newer' }>): string {
  return state.kind === 'older'
    ? `the tables of "${owner}" are at migration ${state.applied}, and this build's last is ${state.latest}; they are migrated when the process that owns them starts`
    : `the tables of "${owner}" have migration ${state.applied}, which this build does not have (its last is ${state.latest})`
}

async function runOwnerMigrations(pinned: Kysely<unknown>, request: DatasourceSqlOpenRequest): Promise<void> {
  const migrator = new Migrator({
    db: pinned,
    provider: { getMigrations: async () => ({ ...request.migrations }) },
    ...ownerMigrationTables(request.name),
    // The caller's transaction already holds the write lock; a transaction of the migrator's own would nest.
    disableTransactions: true,
  })
  const { error } = await migrator.migrateToLatest()
  if (error !== undefined) throw error
}
