/**
 * The 业务洞察 page's statistics, for any signed-in role, each for one agent:
 * `flywheel/alignment`, `flywheel/paths`, and `flywheel/demands` over a span
 * of days, `flywheel/trends` for the days ending at one day, and
 * `flywheel/calendar` for a month. The judged turns come from the flywheel's
 * store; the request counts and the tool calls come from serve's turn
 * metrics, read for the same days in the agent's time zone; when they do not
 * read, an answer holds the judged turns alone. An answer is reused for 30
 * seconds. `POST flywheel/demands/merge` (editor) merges a candidate
 * capability into another, is written to the audit log, and drops the agent's
 * reused answers, so the next read shows the merge.
 * @module @lyteboat/studio-api/studio-flywheel-insight-routes
 */

import type { FlywheelAgentState, FlywheelDayRange } from '@lyteboat/contracts/flywheel'
import {
  STUDIO_FLYWHEEL_TREND_DAYS,
  studioFlywheelDemandMergeRequestSchema,
  type StudioFlywheelAlignment,
  type StudioFlywheelCalendar,
  type StudioFlywheelDemandMergeAnswer,
  type StudioFlywheelDemands,
  type StudioFlywheelPaths,
  type StudioFlywheelTrends,
} from '@lyteboat/contracts/studio-flywheel'
import { StudioApiError, type StudioApiCall, type StudioApiRoute } from './studio-api-router.ts'
import { studioCallerOf, studioRequestOf } from './studio-auth-routes.ts'
import { studioFlywheelAgentIdOf, studioFlywheelAgentOf, studioFlywheelDay, studioFlywheelDayNames, studioFlywheelDayRangeOf, studioFlywheelDaysEndingAt, studioFlywheelMonthOf } from './studio-flywheel-query.ts'
import { studioFlywheelRequestsByDay, studioFlywheelToolHeat, studioFlywheelTurnsOf } from './studio-flywheel-requests.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'
import { STUDIO_FIGURES_REUSE_MS, StudioReusedAnswers } from './studio-reused-answers.ts'

type StudioFlywheelInsightServices = Pick<StudioFlywheelServices, 'agents' | 'insight' | 'metrics' | 'audit' | 'warn'>

async function flywheelAlignment(services: StudioFlywheelInsightServices, agent: FlywheelAgentState, days: FlywheelDayRange): Promise<StudioFlywheelAlignment> {
  const { funnel, previousPeriod, ...alignment } = await services.insight.alignment({ agentId: agent.agentId, ...days, now: Date.now() })
  const turns = await studioFlywheelTurnsOf(services, agent, days)
  // Metrics that did not read for the span are not asked for the span before it.
  const previousTurns = turns === undefined || previousPeriod === null ? undefined : await studioFlywheelTurnsOf(services, agent, previousPeriod)
  const totalTurns = Math.max(turns?.length ?? 0, funnel.evaluatedTurns)
  return {
    ...alignment,
    totalRequests: turns?.length ?? null,
    funnel: { ...funnel, totalTurns, unevaluatedTurns: totalTurns - funnel.evaluatedTurns },
    previousPeriod: previousPeriod === null ? null : { ...previousPeriod, totalTurns: Math.max(previousTurns?.length ?? 0, previousPeriod.evaluatedTurns) },
    tools: studioFlywheelToolHeat(turns ?? []),
  }
}

/** Each day's requests over a span, or undefined when the turn metrics could not be read. */
async function requestsByDayOf(services: StudioFlywheelInsightServices, agent: FlywheelAgentState, days: FlywheelDayRange): Promise<Map<string, number> | undefined> {
  const turns = await studioFlywheelTurnsOf(services, agent, days)
  return turns === undefined ? undefined : studioFlywheelRequestsByDay(turns, agent, days)
}

async function flywheelTrends(services: StudioFlywheelInsightServices, agent: FlywheelAgentState, day: string): Promise<StudioFlywheelTrends> {
  const days = studioFlywheelDaysEndingAt(day, STUDIO_FLYWHEEL_TREND_DAYS)
  const points = await services.insight.trends(agent.agentId, days)
  const requests = await requestsByDayOf(services, agent, days)
  return { day, points: points.map(point => ({ ...point, requestCount: requests === undefined ? null : requests.get(point.day) ?? 0 })) }
}

async function flywheelCalendar(services: StudioFlywheelInsightServices, agent: FlywheelAgentState, month: string, days: FlywheelDayRange): Promise<StudioFlywheelCalendar> {
  const judged = new Map((await services.insight.calendar(agent.agentId, month)).map(day => [day.day, day]))
  const requests = await requestsByDayOf(services, agent, days)
  return {
    month,
    days: studioFlywheelDayNames(days).flatMap((day) => {
      const requestCount = requests === undefined ? null : requests.get(day) ?? 0
      const judgedDay = judged.get(day)
      if (judgedDay === undefined && (requestCount ?? 0) === 0) return []
      return [{ ...judgedDay ?? { day, evaluatedTurns: 0, hasReport: false }, requestCount }]
    }),
  }
}

/** Merge the candidate a call names, audited; answers the agent whose capabilities changed. */
async function mergeFlywheelDemand(services: StudioFlywheelInsightServices, call: StudioApiCall): Promise<string> {
  const actor = studioCallerOf(call).userId
  const { agentId, sourceCapabilityId, targetCapabilityId } = await studioRequestOf(call, studioFlywheelDemandMergeRequestSchema)
  await studioFlywheelAgentOf(services.agents, agentId)
  const merge = await services.agents.mergeDemand(agentId, { sourceCapabilityId, targetCapabilityId, now: Date.now() })
  if (!merge.ok && merge.reason === 'source_not_found') throw new StudioApiError('not_found', `agent ${agentId} has no unmerged candidate capability ${sourceCapabilityId}`)
  if (!merge.ok) throw new StudioApiError('conflict', `capability ${sourceCapabilityId} of agent ${agentId} cannot be merged into ${targetCapabilityId}: the target must be another unmerged candidate or an enabled capability of the agent`)
  await services.audit.record({ actor, action: 'flywheel.demand.merge', agentId, source: sourceCapabilityId, target: targetCapabilityId })
  return agentId
}

/**
 * The routes.
 * @param services - the flywheel's store services, the turn metrics, the audit log, and where turn metrics that do not read are reported.
 */
export function studioFlywheelInsightRoutes(services: StudioFlywheelInsightServices): StudioApiRoute[] {
  const alignments = new StudioReusedAnswers<StudioFlywheelAlignment>(STUDIO_FIGURES_REUSE_MS)
  const paths = new StudioReusedAnswers<StudioFlywheelPaths>(STUDIO_FIGURES_REUSE_MS)
  const demands = new StudioReusedAnswers<StudioFlywheelDemands>(STUDIO_FIGURES_REUSE_MS)
  const trends = new StudioReusedAnswers<StudioFlywheelTrends>(STUDIO_FIGURES_REUSE_MS)
  const calendars = new StudioReusedAnswers<StudioFlywheelCalendar>(STUDIO_FIGURES_REUSE_MS)
  // A merge moves an agent's judged turns between capabilities: its count is part of every key, so no answer made before it is given again.
  const merges = new Map<string, number>()
  const keyOf = (agentId: string, days: string): string => `${days} ${String(merges.get(agentId) ?? 0)} ${agentId}`
  const agentOf = (call: StudioApiCall): Promise<FlywheelAgentState> => studioFlywheelAgentOf(services.agents, studioFlywheelAgentIdOf(call.query))
  /** The span a call names and its agent: a bad span is refused before an agent the store does not know. */
  const agentSpanOf = async (call: StudioApiCall): Promise<{ agent: FlywheelAgentState; days: FlywheelDayRange; key: string }> => {
    const days = studioFlywheelDayRangeOf(call.query)
    const agent = await agentOf(call)
    return { agent, days, key: keyOf(agent.agentId, `${days.fromDay} ${days.toDay}`) }
  }
  return [
    {
      method: 'GET', path: 'flywheel/alignment', access: 'viewer',
      handle: async (call) => {
        const { agent, days, key } = await agentSpanOf(call)
        return alignments.get(key, () => flywheelAlignment(services, agent, days))
      },
    },
    {
      method: 'GET', path: 'flywheel/paths', access: 'viewer',
      handle: async (call) => {
        const { agent, days, key } = await agentSpanOf(call)
        return paths.get(key, () => services.insight.paths({ agentId: agent.agentId, ...days, now: Date.now() }))
      },
    },
    {
      method: 'GET', path: 'flywheel/demands', access: 'viewer',
      handle: async (call) => {
        const { agent, days, key } = await agentSpanOf(call)
        return demands.get(key, () => services.insight.demands({ agentId: agent.agentId, ...days, now: Date.now() }))
      },
    },
    {
      method: 'POST', path: 'flywheel/demands/merge', access: 'editor',
      handle: async (call) => {
        const agentId = await mergeFlywheelDemand(services, call)
        merges.set(agentId, (merges.get(agentId) ?? 0) + 1)
        const answer: StudioFlywheelDemandMergeAnswer = { merged: true }
        return answer
      },
    },
    {
      method: 'GET', path: 'flywheel/trends', access: 'viewer',
      handle: async (call) => {
        const day = studioFlywheelDay(call.query.get('day') ?? '', 'day')
        const agent = await agentOf(call)
        return trends.get(keyOf(agent.agentId, day), () => flywheelTrends(services, agent, day))
      },
    },
    {
      method: 'GET', path: 'flywheel/calendar', access: 'viewer',
      handle: async (call) => {
        const { month, ...days } = studioFlywheelMonthOf(call.query)
        const agent = await agentOf(call)
        return calendars.get(keyOf(agent.agentId, month), () => flywheelCalendar(services, agent, month, days))
      },
    },
  ]
}
