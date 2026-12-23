/**
 * The overview's endpoints, for any signed-in role, from serve's turn metrics:
 * `dashboard/overview` (every agent's turns by skill),
 * `dashboard/agents/:id/runs` (one agent's figures by day, or by hour for a
 * single day), and `dashboard/agents/:id/errored-sessions` (its sessions with
 * an errored turn). A range is two days of the Studio's calendar, both
 * included; an answer is reused for 30 seconds. Chat-dock turns are not in
 * the metrics, so they count nowhere here.
 * @module @lyteboat/studio-api/studio-overview-routes
 */

import type { AgentCatalogService } from '@lyteboat/agent-catalog'
import type { AgentInspectorService } from '@lyteboat/agent-inspector'
import { STUDIO_AGENT_RUN_MAX_DAYS, STUDIO_FLEET_OVERVIEW_MAX_DAYS, type StudioAgentRunOverview, type StudioErroredSessionsAnswer, type StudioFleetOverview } from '@lyteboat/contracts/studio'
import type { SessionIndexService } from '@lyteboat/session-index'
import type { TurnMetricsReaderService } from '@lyteboat/turn-metrics/reader'
import { studioAgentRunOverview, studioErroredSessions, type StudioAgentRunInventory, type StudioAgentRunTurn } from './studio-agent-runs.ts'
import { StudioApiError, studioCatalogSettled, type StudioApiCall, type StudioApiRoute } from './studio-api-router.ts'
import { studioWholeNumberOf } from './studio-auth-routes.ts'
import { isStudioDay, studioDayCount, studioHoursOf, type StudioCalendar } from './studio-calendar.ts'
import { studioFleetAgents } from './studio-fleet-overview.ts'
import { STUDIO_FIGURES_REUSE_MS, StudioReusedAnswers } from './studio-reused-answers.ts'
import { settledAgentOf } from './studio-workspace-routes.ts'

/** What the overview reads. */
interface StudioOverviewServices {
  catalog: AgentCatalogService
  inspector: AgentInspectorService
  sessions: SessionIndexService
  metrics: TurnMetricsReaderService
  calendar: StudioCalendar
}

/** Days of the calendar, both included. */
interface StudioDayRange {
  fromDay: string
  toDay: string
}

const ERRORED_SESSIONS_DEFAULT = 5
const ERRORED_SESSIONS_MAX = 50
/** dsh's tool that loads a skill; turn metrics leave its calls out, so it has no row. */
const SKILL_LOAD_TOOL = 'skill'

function dayOf(query: URLSearchParams, name: string): string {
  const day = query.get(name) ?? ''
  if (!isStudioDay(day)) throw new StudioApiError('invalid_request', `${name} must be a day, YYYY-MM-DD`)
  return day
}

function dayRangeOf(query: URLSearchParams, maxDays: number): StudioDayRange {
  const range = { fromDay: dayOf(query, 'from'), toDay: dayOf(query, 'to') }
  const count = studioDayCount(range.fromDay, range.toDay)
  if (count < 1) throw new StudioApiError('invalid_request', 'to must not be before from')
  if (count > maxDays) throw new StudioApiError('invalid_request', `the range must not be longer than ${String(maxDays)} days`)
  return range
}

function erroredLimitOf(query: URLSearchParams): number {
  const limit = studioWholeNumberOf(query, 'limit', ERRORED_SESSIONS_DEFAULT, ERRORED_SESSIONS_MAX)
  if (limit === 0) throw new StudioApiError('invalid_request', `limit must be 1 to ${String(ERRORED_SESSIONS_MAX)}`)
  return limit
}

async function fleetOverview({ catalog, metrics, calendar }: StudioOverviewServices, { fromDay, toDay }: StudioDayRange): Promise<StudioFleetOverview> {
  await studioCatalogSettled(catalog.whenReady())
  const { startedAt, endedAt } = calendar.span(fromDay, toDay)
  // The reader's range includes its end.
  const turns = await metrics.records(startedAt, endedAt - 1)
  return { fromDay, toDay, agents: studioFleetAgents(catalog.list().map(entry => entry.id), turns) }
}

async function agentTurnsOf({ metrics, sessions, calendar }: StudioOverviewServices, agentId: string, { fromDay, toDay }: StudioDayRange): Promise<StudioAgentRunTurn[]> {
  const { startedAt, endedAt } = calendar.span(fromDay, toDay)
  return (await metrics.records(startedAt, endedAt - 1, agentId)).map(turn => ({ ...turn, ...sessions.turnStatusOf(turn) }))
}

async function inventoryOf({ inspector }: StudioOverviewServices, agentId: string): Promise<StudioAgentRunInventory> {
  const skills = (await inspector.skills(agentId))?.skills ?? []
  const tools = await inspector.tools(agentId) ?? []
  return { skills: skills.map(skill => skill.name), tools: tools.filter(tool => tool.reach !== 'hidden' && tool.name !== SKILL_LOAD_TOOL).map(tool => tool.name) }
}

async function agentRuns(services: StudioOverviewServices, agentId: string, range: StudioDayRange): Promise<StudioAgentRunOverview> {
  const { calendar } = services
  const turns = await agentTurnsOf(services, agentId, range)
  const inventory = await inventoryOf(services, agentId)
  return range.fromDay === range.toDay
    ? studioAgentRunOverview(turns, 'hour', studioHoursOf(calendar.span(range.fromDay, range.toDay)), inventory)
    : studioAgentRunOverview(turns, 'day', calendar.days(range.fromDay, range.toDay), inventory)
}

async function erroredSessions(services: StudioOverviewServices, agentId: string, range: StudioDayRange, limit: number): Promise<StudioErroredSessionsAnswer> {
  const errored = studioErroredSessions(await agentTurnsOf(services, agentId, range), limit)
  return {
    sessions: await Promise.all(errored.map(async (session) => {
      const question = (await services.sessions.detail(agentId, session.sessionId))?.summary.firstMessage
      return { ...session, ...question === undefined ? {} : { question } }
    })),
  }
}

/**
 * The routes.
 * @param services - the catalog, the inspector, the session index, the turn-metrics reader, and the calendar days are counted in.
 */
export function studioOverviewRoutes(services: StudioOverviewServices): StudioApiRoute[] {
  const fleet = new StudioReusedAnswers<StudioFleetOverview>(STUDIO_FIGURES_REUSE_MS)
  const runs = new StudioReusedAnswers<StudioAgentRunOverview>(STUDIO_FIGURES_REUSE_MS)
  const errored = new StudioReusedAnswers<StudioErroredSessionsAnswer>(STUDIO_FIGURES_REUSE_MS)
  /** The agent a call names and its range: a bad range is refused before an agent the catalog does not serve. */
  const agentCallOf = async (call: StudioApiCall): Promise<{ agentId: string; range: StudioDayRange }> => {
    const range = dayRangeOf(call.query, STUDIO_AGENT_RUN_MAX_DAYS)
    return { agentId: (await settledAgentOf(services.catalog, call.params['id'] ?? '')).id, range }
  }
  return [
    {
      method: 'GET', path: 'dashboard/overview', access: 'viewer',
      handle: (call) => {
        const range = dayRangeOf(call.query, STUDIO_FLEET_OVERVIEW_MAX_DAYS)
        return fleet.get(`${range.fromDay} ${range.toDay}`, () => fleetOverview(services, range))
      },
    },
    {
      method: 'GET', path: 'dashboard/agents/:id/runs', access: 'viewer',
      handle: async (call) => {
        const { agentId, range } = await agentCallOf(call)
        return runs.get(`${range.fromDay} ${range.toDay} ${agentId}`, () => agentRuns(services, agentId, range))
      },
    },
    {
      method: 'GET', path: 'dashboard/agents/:id/errored-sessions', access: 'viewer',
      handle: async (call) => {
        const limit = erroredLimitOf(call.query)
        const { agentId, range } = await agentCallOf(call)
        return errored.get(`${range.fromDay} ${range.toDay} ${String(limit)} ${agentId}`, () => erroredSessions(services, agentId, range, limit))
      },
    },
  ]
}
