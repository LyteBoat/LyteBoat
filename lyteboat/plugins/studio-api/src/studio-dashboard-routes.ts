/**
 * `dashboard/running`, for any signed-in role: the turns serve processes are
 * running, from their heartbeats. The overview's figures are in
 * `studio-overview-routes.ts`.
 * @module @lyteboat/studio-api/studio-dashboard-routes
 */

import type { AgentCatalogService } from '@lyteboat/agent-catalog'
import type { StudioDashboardRunning } from '@lyteboat/contracts/studio'
import type { TurnMetricsReaderService } from '@lyteboat/turn-metrics/reader'
import type { StudioApiRoute } from './studio-api-router.ts'

/** Where the running turns and their agents are read. */
interface StudioDashboardServices {
  catalog: AgentCatalogService
  metrics: TurnMetricsReaderService
}

async function dashboardRunning(services: StudioDashboardServices): Promise<StudioDashboardRunning> {
  const counts = new Map<string, number>()
  for (const turn of await services.metrics.running()) counts.set(turn.agentId, (counts.get(turn.agentId) ?? 0) + 1)
  const agents = services.catalog.list()
    .filter(entry => (counts.get(entry.id) ?? 0) > 0)
    .map(entry => ({ agentId: entry.id, agentLabel: entry.name ?? entry.id, running: counts.get(entry.id) ?? 0 }))
  return { total: agents.reduce((sum, agent) => sum + agent.running, 0), agents }
}

/**
 * The route.
 * @param services - the catalog and the turn-metrics reader.
 */
export function studioDashboardRoutes(services: StudioDashboardServices): StudioApiRoute[] {
  return [{ method: 'GET', path: 'dashboard/running', access: 'viewer', handle: () => dashboardRunning(services) }]
}
