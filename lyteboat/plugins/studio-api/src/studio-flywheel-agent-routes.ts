/**
 * The flywheel's endpoints about an agent's scoring state, for any signed-in
 * role: `flywheel/agents` (every agent the store knows, with the catalog's
 * name), `flywheel/availability` (the agent's latest day with a judged turn,
 * and today), and `flywheel/status` (its state, and the day's scoring jobs by
 * state). An agent the store does not know is `not_found`.
 * @module @lyteboat/studio-api/studio-flywheel-agent-routes
 */

import type { StudioApiRoute } from './studio-api-router.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

/**
 * The routes.
 * @param _services - the flywheel's store services and the agent catalog.
 */
export function studioFlywheelAgentRoutes(_services: Pick<StudioFlywheelServices, 'agents' | 'jobs' | 'insight' | 'catalog'>): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/agents', access: 'viewer', handle: () => { throw new Error('not implemented') } },
    { method: 'GET', path: 'flywheel/availability', access: 'viewer', handle: () => { throw new Error('not implemented') } },
    { method: 'GET', path: 'flywheel/status', access: 'viewer', handle: () => { throw new Error('not implemented') } },
  ]
}
