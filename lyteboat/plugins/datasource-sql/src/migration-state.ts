/**
 * Where an owner's tables stand against its migrations, read from the
 * owner's migration table; the same for every dialect.
 * @module @lyteboat/datasource-sql/migration-state
 */

import { sql, type Kysely } from 'kysely'
import type { DatasourceSqlMigrations } from './datasource-sql-dialect.ts'

const OWNER_NAME = /^[a-z][a-z0-9_]*$/u

/** The tables that record one owner's applied migrations. */
interface OwnerMigrationTables {
  migrationTableName: string
  migrationLockTableName: string
}

/**
 * @param owner - the owner's name.
 * @returns the names of its migration table and Kysely's lock table beside it.
 * @throws when the name cannot be part of a table name.
 */
export function ownerMigrationTables(owner: string): OwnerMigrationTables {
  if (!OWNER_NAME.test(owner)) throw new Error(`lyteboat datasource sql: "${owner}" cannot name an owner of tables; use lower-case letters, digits, and "_"`)
  return { migrationTableName: `lyteboat_${owner}_migration`, migrationLockTableName: `lyteboat_${owner}_migration_lock` }
}

/**
 * An owner's tables against its migrations: `current` at its last migration,
 * `none` when nothing was applied, `older` when some are not applied yet,
 * `newer` when a migration is applied that the owner does not have.
 */
export type OwnerMigrationState =
  | { kind: 'current'; version: string }
  | { kind: 'none' }
  | { kind: 'older'; applied: string; latest: string }
  | { kind: 'newer'; applied: string; latest: string }

/**
 * @param db - the database, or a transaction on it.
 * @param owner - the owner's name.
 * @param migrations - the owner's migrations.
 * @returns where the owner's tables stand.
 */
export async function readOwnerMigrationState(db: Kysely<unknown>, owner: string, migrations: DatasourceSqlMigrations): Promise<OwnerMigrationState> {
  const { migrationTableName } = ownerMigrationTables(owner)
  const names = Object.keys(migrations).sort()
  const latest = names.at(-1)
  if (latest === undefined) throw new Error(`lyteboat datasource sql: the owner "${owner}" has no migration`)
  const tables = await db.introspection.getTables({ withInternalKyselyTables: true })
  if (!tables.some(table => table.name === migrationTableName)) return { kind: 'none' }
  const applied = (await sql<{ name: string }>`select name from ${sql.table(migrationTableName)} order by name`.execute(db)).rows.map(row => row.name)
  const last = applied.at(-1)
  if (last === undefined) return { kind: 'none' }
  const unknown = applied.findLast(name => !names.includes(name))
  if (unknown !== undefined) return { kind: 'newer', applied: unknown, latest }
  return applied.length < names.length ? { kind: 'older', applied: last, latest } : { kind: 'current', version: last }
}
