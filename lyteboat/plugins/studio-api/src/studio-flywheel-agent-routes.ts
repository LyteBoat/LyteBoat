/**
 * The flywheel's endpoints about an agent's scoring state, for any signed-in
 * role: `flywheel/agents` (every agent the store knows, with the catalog's
 * name), `flywheel/availability` (the agent's latest day with a judged turn,
 * and today), and `flywheel/status` (its state, the turns queued for scoring
 * on the day by the state of each turn's latest scoring job, the most turns
 * one deep review holds, and for an editor how many of its issues nobody
 * decided on yet; a viewer's answer names no issue). An agent's state says
 * whether a scoring process serves it now, read from its heartbeat. An agent
 * the store does not know is `not_found`.
 * @module @lyteboat/studio-api/studio-flywheel-agent-routes
 */

import type { FlywheelAgentState } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelAgent, StudioFlywheelAgentsAnswer, StudioFlywheelAvailability, StudioFlywheelStatus } from '@lyteboat/contracts/studio-flywheel'
import type { StudioRole } from '@lyteboat/contracts/studio'
import { isStudioRoleAtLeast, studioCatalogSettled, type StudioApiRoute } from './studio-api-router.ts'
import { studioCallerOf } from './studio-auth-routes.ts'
import { StudioCalendar } from './studio-calendar.ts'
import { isStudioFlywheelAgentServed, studioFlywheelAgentIdOf, studioFlywheelAgentOf, studioFlywheelDay } from './studio-flywheel-query.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelAgentServices = Pick<StudioFlywheelServices, 'agents' | 'jobs' | 'insight' | 'issues' | 'catalog' | 'workerStaleMs' | 'reviewMaxTurns'>

function scoringStateOf(agent: FlywheelAgentState, now: number, workerStaleMs: number): Omit<StudioFlywheelAgent, 'agentId' | 'name'> {
  return {
    evaluationEnabled: agent.enabled,
    ready: agent.blockedReason === undefined,
    ...agent.blockedReason === undefined ? {} : { notReadyReason: agent.blockedReason },
    served: isStudioFlywheelAgentServed(agent, now, workerStaleMs),
    monitoringPaused: agent.paused,
  }
}

/**
 * @param agent - an agent's scoring state.
 * @param catalog - the agent catalog, which names the agent while it serves it.
 * @param now - the time its heartbeat is read at.
 * @param workerStaleMs - how old a scoring process's heartbeat may be.
 * @returns the agent as the flywheel's endpoints answer it.
 */
export async function studioFlywheelAgentAnswer(agent: FlywheelAgentState, catalog: StudioFlywheelServices['catalog'], now: number, workerStaleMs: number): Promise<StudioFlywheelAgent> {
  await studioCatalogSettled(catalog.whenReady())
  return { agentId: agent.agentId, name: catalog.get(agent.agentId)?.name ?? agent.agentId, ...scoringStateOf(agent, now, workerStaleMs) }
}

async function flywheelAgents({ agents, catalog, workerStaleMs }: StudioFlywheelAgentServices): Promise<StudioFlywheelAgentsAnswer> {
  const now = Date.now()
  const known = await agents.list(now)
  return { agents: await Promise.all(known.map(agent => studioFlywheelAgentAnswer(agent, catalog, now, workerStaleMs))) }
}

async function flywheelAvailability({ agents, insight }: StudioFlywheelAgentServices, agentId: string): Promise<StudioFlywheelAvailability> {
  const now = Date.now()
  const agent = await studioFlywheelAgentOf(agents, agentId, now)
  return { latestDay: await insight.latestDay(agentId) ?? null, today: new StudioCalendar(agent.timeZone).dayAt(now) }
}

async function flywheelStatus({ agents, jobs, issues, workerStaleMs, reviewMaxTurns }: StudioFlywheelAgentServices, role: StudioRole, agentId: string, day: string): Promise<StudioFlywheelStatus> {
  const now = Date.now()
  const agent = await studioFlywheelAgentOf(agents, agentId, now)
  const { startedAt, endedAt } = new StudioCalendar(agent.timeZone).span(day, day)
  // By turn, so a day scored again does not count its turns twice.
  const { done, queued, running, failed } = (await jobs.counts(agentId, { since: startedAt, until: endedAt, latestPerTurn: true })).evaluate
  // The counts are over the whole ledger whatever is listed, so no issue is read.
  const openIssues = isStudioRoleAtLeast(role, 'editor') ? (await issues.list({ agentId, statuses: [], limit: 0 })).counts.open : null
  return { ...scoringStateOf(agent, now, workerStaleMs), day, turnDayCounts: { completed: done, pending: queued, running, failed }, usedTokensToday: agent.usedTokensToday, rateTier: agent.rateTier, reviewMaxTurns, openIssues }
}

/**
 * The routes.
 * @param services - the flywheel's store services, the agent catalog, how old a scoring process's heartbeat may be, and the most turns of a review.
 */
export function studioFlywheelAgentRoutes(services: StudioFlywheelAgentServices): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/agents', access: 'viewer', handle: () => flywheelAgents(services) },
    { method: 'GET', path: 'flywheel/availability', access: 'viewer', handle: call => flywheelAvailability(services, studioFlywheelAgentIdOf(call.query)) },
    {
      method: 'GET', path: 'flywheel/status', access: 'viewer',
      handle: call => flywheelStatus(services, studioCallerOf(call).role, studioFlywheelAgentIdOf(call.query), studioFlywheelDay(call.query.get('day') ?? '', 'day')),
    },
  ]
}
