/**
 * The flywheel's database handle, shared by the package's three services.
 * The `flywheelStore` service owns it and keeps it under
 * {@link flywheelDatabase}, a key the package does not export, so the other
 * two reach it and nothing outside the package can.
 *
 * A process that migrates brings the tables up once, when it mounts or when
 * it is told to ({@link FlywheelDatabase.bringUp}), and that fails when it
 * cannot. A process that does not migrate reads the state again on every
 * probe: tables that are missing, older, or in another time zone become
 * usable, or stop being so, without a restart.
 * @module @lyteboat/flywheel-store/flywheel-database
 */

import type { Kysely } from 'kysely'
import type { DatasourceSql } from '@lyteboat/datasource-sql'
import { FLYWHEEL_TABLES_OWNER, flywheelMigrations } from './flywheel-migrations.ts'
import type { FlywheelTables } from './flywheel-tables.ts'
import type { FlywheelStoreAvailability } from './index.ts'


/** The flywheel's tables as one process sees them. */
export class FlywheelDatabase {
  private db: Kysely<FlywheelTables> | undefined
  private state: FlywheelStoreAvailability = { available: false, reason: 'missing', message: 'the flywheel\'s tables were not opened yet' }

  /** Whether this process creates and migrates the tables. */
  private migrating = false

  /**
   * @param datasource - the deployment's SQL database.
   * @param timeZone - the time zone this process cuts days in.
   */
  constructor(readonly datasource: DatasourceSql, readonly timeZone: string) {}

  /** Whether this process brought the tables up, so it need not read their state again. */
  get migrates(): boolean {
    return this.migrating
  }

  /** Whether the tables are usable, as of the last probe. */
  get availability(): FlywheelStoreAvailability {
    return this.state
  }

  /**
   * @returns the handle on the flywheel's tables.
   * @throws when they are not usable by this process.
   */
  handle(): Kysely<FlywheelTables> {
    if (this.db === undefined || !this.state.available) throw new Error(`lyteboat flywheel store: the flywheel's tables are not available: ${this.state.available ? 'not opened' : this.state.message}`)
    return this.db
  }

  /**
   * Create the database and migrate the tables to this build; from then on this process is one that migrates.
   * @returns the availability it found.
   * @throws when the tables cannot be brought up or record another time zone.
   */
  bringUp(): Promise<FlywheelStoreAvailability> {
    this.migrating = true
    return this.probe()
  }

  /**
   * Open the tables, or read their state again.
   * @returns the availability it found.
   * @throws in a migrating process, when the tables cannot be brought up or record another time zone.
   */
  async probe(): Promise<FlywheelStoreAvailability> {
    const opened = await this.datasource.open<FlywheelTables>({ name: FLYWHEEL_TABLES_OWNER, migrations: flywheelMigrations, mode: this.migrating ? 'migrate' : 'existing' })
    if (opened.state !== 'ready') {
      this.db = undefined
      this.state = { available: false, reason: opened.state, message: opened.message }
      return this.state
    }
    this.db = opened.db
    const recorded = await recordedFlywheelTimeZone(opened.db)
    if (recorded !== undefined && recorded !== this.timeZone) {
      const message = `the database cuts days in ${recorded}, and this process is configured for ${this.timeZone}; set the flywheel store's \`timeZone\` to ${recorded}`
      if (this.migrating) throw new Error(`lyteboat flywheel store: ${message}`)
      this.state = { available: false, reason: 'time_zone', message }
      return this.state
    }
    this.state = { available: true, schemaVersion: opened.version, timeZone: this.timeZone }
    return this.state
  }
}

/**
 * The time zone the database's days are cut in: the first agent synced
 * records it on its row, and every later agent must carry the same.
 * @param db - the handle, or a transaction on it.
 * @returns the recorded time zone, or undefined before the first agent.
 */
export async function recordedFlywheelTimeZone(db: Kysely<FlywheelTables>): Promise<string | undefined> {
  const agent = await db.selectFrom('flywheel_agents').select('time_zone').orderBy('agent_id').limit(1).executeTakeFirst()
  return agent?.time_zone
}

/** The key the `flywheelStore` service keeps its database under, for the package's other services. */
export const flywheelDatabase: unique symbol = Symbol('lyteboat.flywheelStore.database')
