/**
 * The scores the Studio's other pages show, for any signed-in role:
 * `flywheel/fleet-summary` (every agent's judged turns over a span of the
 * Studio's days, for the overview; reused for 30 seconds) and
 * `flywheel/agents/:id/sessions/:sid/evaluations` (one session's judged
 * turns, for the session page).
 * @module @lyteboat/studio-api/studio-flywheel-score-routes
 */

import type { StudioApiRoute } from './studio-api-router.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

/**
 * The routes.
 * @param _services - the flywheel's store services.
 */
export function studioFlywheelScoreRoutes(_services: Pick<StudioFlywheelServices, 'store' | 'insight'>): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/fleet-summary', access: 'viewer', handle: () => { throw new Error('not implemented') } },
    { method: 'GET', path: 'flywheel/agents/:id/sessions/:sid/evaluations', access: 'viewer', handle: () => { throw new Error('not implemented') } },
  ]
}
