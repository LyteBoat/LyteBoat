/**
 * The 业务洞察 page's statistics, for any signed-in role, each for one agent:
 * `flywheel/alignment`, `flywheel/paths`, and `flywheel/demands` over a span
 * of days, `flywheel/trends` for the days ending at one day, and
 * `flywheel/calendar` for a month. The judged turns come from the flywheel's
 * store; the request counts and the tool calls come from serve's turn
 * metrics, read for the same days in the agent's time zone. An answer is
 * reused for 30 seconds. `POST flywheel/demands/merge` (editor) merges a
 * candidate capability into another and is written to the audit log.
 * @module @lyteboat/studio-api/studio-flywheel-insight-routes
 */

import type { StudioApiRoute } from './studio-api-router.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

/**
 * The routes.
 * @param _services - the flywheel's store services, the turn metrics, and the audit log.
 */
export function studioFlywheelInsightRoutes(_services: Pick<StudioFlywheelServices, 'agents' | 'insight' | 'metrics' | 'audit'>): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/alignment', access: 'viewer', handle: () => { throw new Error('not implemented') } },
    { method: 'GET', path: 'flywheel/paths', access: 'viewer', handle: () => { throw new Error('not implemented') } },
    { method: 'GET', path: 'flywheel/demands', access: 'viewer', handle: () => { throw new Error('not implemented') } },
    { method: 'POST', path: 'flywheel/demands/merge', access: 'editor', handle: () => { throw new Error('not implemented') } },
    { method: 'GET', path: 'flywheel/trends', access: 'viewer', handle: () => { throw new Error('not implemented') } },
    { method: 'GET', path: 'flywheel/calendar', access: 'viewer', handle: () => { throw new Error('not implemented') } },
  ]
}
