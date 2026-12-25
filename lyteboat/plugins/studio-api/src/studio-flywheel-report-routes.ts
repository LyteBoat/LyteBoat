/**
 * The daily report's endpoints: `flywheel/reports` (any signed-in role) reads
 * one agent's report of one day, with where each of its quotes leads, and the
 * attempt after it while that one is pending or failed. `POST
 * flywheel/reports/generate` (editor) queues the day's next attempt for the
 * scoring process and is written to the audit log; it is refused while no
 * scoring process serves the agent, since nothing would write the report.
 * @module @lyteboat/studio-api/studio-flywheel-report-routes
 */

import type { StudioApiRoute } from './studio-api-router.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

/**
 * The routes.
 * @param _services - the flywheel's store services, the audit log, and how old a scoring process's heartbeat may be.
 */
export function studioFlywheelReportRoutes(_services: Pick<StudioFlywheelServices, 'agents' | 'reports' | 'audit' | 'workerStaleMs'>): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/reports', access: 'viewer', handle: () => { throw new Error('not implemented') } },
    { method: 'POST', path: 'flywheel/reports/generate', access: 'editor', handle: () => { throw new Error('not implemented') } },
  ]
}
