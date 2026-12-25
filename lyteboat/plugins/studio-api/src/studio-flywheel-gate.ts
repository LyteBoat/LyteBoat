/**
 * Whether the Studio shows the flywheel, and the check in front of every
 * flywheel endpoint. `config/flywheel` answers for any signed-in role, with
 * or without the flywheel's store mounted, so the pages can leave every
 * flywheel entry out. The endpoints under `flywheel/` exist only while the
 * store's services are mounted, and each asks the store first whether its
 * tables can be used: a database no scoring process ever made, or one this
 * build cannot read, refuses the call as `not_found` with the store's reason.
 * The Studio never creates or migrates the flywheel's tables.
 * @module @lyteboat/studio-api/studio-flywheel-gate
 */

import type { ServerResponse } from 'node:http'
import type { StudioFlywheelGate } from '@lyteboat/contracts/studio-flywheel'
import type { FlywheelStore } from '@lyteboat/flywheel-store'
import { StudioApiError, type StudioApiCall, type StudioApiRoute } from './studio-api-router.ts'

const NOT_MOUNTED_MESSAGE = 'this Studio runs without the flywheel store'

/**
 * @param store - the flywheel's store, or undefined while it is not mounted.
 * @returns what `config/flywheel` answers.
 */
function studioFlywheelGateOf(store: FlywheelStore | undefined): StudioFlywheelGate {
  if (store === undefined) return { available: false, reason: 'not_mounted', message: NOT_MOUNTED_MESSAGE }
  const availability = store.availability()
  return availability.available ? { available: true } : { available: false, reason: availability.reason, message: availability.message }
}

/**
 * The `config/flywheel` route.
 * @param store - reads the flywheel's store as it is mounted now.
 */
export function studioFlywheelGateRoutes(store: () => FlywheelStore | undefined): StudioApiRoute[] {
  return [{ method: 'GET', path: 'config/flywheel', access: 'viewer', handle: () => studioFlywheelGateOf(store()) }]
}

/**
 * @param store - the flywheel's store.
 * @param routes - the flywheel's endpoints.
 * @returns the endpoints, each refusing as `not_found` while the store's tables cannot be used.
 */
export function gatedStudioFlywheelRoutes(store: FlywheelStore, routes: readonly StudioApiRoute[]): StudioApiRoute[] {
  const assertUsable = (): void => {
    const gate = studioFlywheelGateOf(store)
    if (!gate.available) throw new StudioApiError('not_found', `the flywheel is not available: ${gate.message}`)
  }
  return routes.map((route): StudioApiRoute => {
    if (route.kind === 'stream') {
      return { ...route, stream: async (call: StudioApiCall, response: ServerResponse) => { assertUsable(); await route.stream(call, response) } }
    }
    return { ...route, handle: (call: StudioApiCall) => { assertUsable(); return route.handle(call) } }
  })
}
