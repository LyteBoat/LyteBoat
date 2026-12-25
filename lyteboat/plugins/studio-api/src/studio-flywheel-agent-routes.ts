/**
 * The flywheel's endpoints about an agent's scoring state, for any signed-in
 * role: `flywheel/agents` (every agent the store knows, with the catalog's
 * name), `flywheel/availability` (the agent's latest day with a judged turn,
 * and today), and `flywheel/status` (its state, and the day's scoring jobs by
 * state). An agent the store does not know is `not_found`.
 * @module @lyteboat/studio-api/studio-flywheel-agent-routes
 */

import type { FlywheelAgentState } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelAgent, StudioFlywheelAgentsAnswer, StudioFlywheelAvailability, StudioFlywheelStatus } from '@lyteboat/contracts/studio-flywheel'
import { studioCatalogSettled, type StudioApiRoute } from './studio-api-router.ts'
import { StudioCalendar } from './studio-calendar.ts'
import { studioFlywheelAgentIdOf, studioFlywheelAgentOf, studioFlywheelDay, studioFlywheelDayAt } from './studio-flywheel-query.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelAgentServices = Pick<StudioFlywheelServices, 'agents' | 'jobs' | 'insight' | 'catalog'>

function scoringStateOf(agent: FlywheelAgentState): Omit<StudioFlywheelAgent, 'agentId' | 'name'> {
  return {
    evaluationEnabled: agent.enabled,
    ready: agent.blockedReason === undefined,
    ...agent.blockedReason === undefined ? {} : { notReadyReason: agent.blockedReason },
    monitoringPaused: agent.paused,
  }
}

async function flywheelAgents({ agents, catalog }: StudioFlywheelAgentServices): Promise<StudioFlywheelAgentsAnswer> {
  const known = await agents.list()
  await studioCatalogSettled(catalog.whenReady())
  return { agents: known.map(agent => ({ agentId: agent.agentId, name: catalog.get(agent.agentId)?.name ?? agent.agentId, ...scoringStateOf(agent) })) }
}

async function flywheelAvailability({ agents, insight }: StudioFlywheelAgentServices, agentId: string): Promise<StudioFlywheelAvailability> {
  const now = Date.now()
  const agent = await studioFlywheelAgentOf(agents, agentId, now)
  return { latestDay: await insight.latestDay(agentId) ?? null, today: studioFlywheelDayAt(agent.timeZone, now) }
}

async function flywheelStatus({ agents, jobs }: StudioFlywheelAgentServices, agentId: string, day: string): Promise<StudioFlywheelStatus> {
  const agent = await studioFlywheelAgentOf(agents, agentId)
  const { startedAt, endedAt } = new StudioCalendar(agent.timeZone).span(day, day)
  const { done, queued, running, failed } = (await jobs.counts(agentId, { since: startedAt, until: endedAt })).evaluate
  return { ...scoringStateOf(agent), day, turnDayCounts: { completed: done, pending: queued, running, failed } }
}

/**
 * The routes.
 * @param services - the flywheel's store services and the agent catalog.
 */
export function studioFlywheelAgentRoutes(services: StudioFlywheelAgentServices): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/agents', access: 'viewer', handle: () => flywheelAgents(services) },
    { method: 'GET', path: 'flywheel/availability', access: 'viewer', handle: call => flywheelAvailability(services, studioFlywheelAgentIdOf(call.query)) },
    {
      method: 'GET', path: 'flywheel/status', access: 'viewer',
      handle: call => flywheelStatus(services, studioFlywheelAgentIdOf(call.query), studioFlywheelDay(call.query.get('day') ?? '', 'day')),
    },
  ]
}
