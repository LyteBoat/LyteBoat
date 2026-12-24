/**
 * How the package's other services reach the database handle the
 * `flywheelStore` service owns.
 * @module @lyteboat/flywheel-store/shared-flywheel-database
 */

import type { Context } from '@deepseek-ai/cordis'
import { flywheelDatabase, type FlywheelDatabase } from './flywheel-database.ts'
import FlywheelStoreService from './index.ts'

/**
 * @param ctx - the context of a service that injects `flywheelStore`.
 * @returns the database handle of the mounted `flywheelStore`.
 * @throws when `flywheelStore` is another implementation, which has no handle to share.
 */
export function sharedFlywheelDatabase(ctx: Context): FlywheelDatabase {
  const store = ctx.flywheelStore
  if (!(store instanceof FlywheelStoreService)) throw new Error('lyteboat flywheel store: flywheelStoreAgents and flywheelStoreJobs run on this package\'s flywheelStore; mount @lyteboat/flywheel-store before them')
  return store[flywheelDatabase]
}
