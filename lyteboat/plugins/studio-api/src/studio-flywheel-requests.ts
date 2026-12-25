/**
 * What serve's turn metrics add to an agent's flywheel statistics: its
 * requests (one recorded turn is one request, however it ended) by day, and
 * its tool calls by tool. The days are the agent's, cut in the time zone its
 * flywheel state records, which need not be the Studio's. Metrics that do not
 * read are reported once and answered as undefined, so a page still shows the
 * judged turns.
 * @module @lyteboat/studio-api/studio-flywheel-requests
 */

import type { LyteboatTurnMetric } from '@lyteboat/contracts'
import type { FlywheelAgentState, FlywheelDayRange } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelToolHeat } from '@lyteboat/contracts/studio-flywheel'
import type { TurnMetricsReaderService } from '@lyteboat/turn-metrics/reader'
import { StudioCalendar } from './studio-calendar.ts'
import { studioFlywheelDayNames } from './studio-flywheel-query.ts'

/** dsh's tool that loads a skill: a step of routing, not a call the agent's work made. */
const SKILL_LOAD_TOOL = 'skill'

/** Where the turn metrics are read from, and where a failed read is reported. */
interface StudioFlywheelMetricsSource {
  metrics: TurnMetricsReaderService
  warn: (message: string) => void
}

/**
 * @param source - the turn-metrics reader, and where a failure is reported.
 * @param agent - the agent, whose time zone cuts the days.
 * @param days - a span of the agent's days.
 * @returns the turns the agent started in the span, or undefined when the metrics could not be read.
 */
export async function studioFlywheelTurnsOf(source: StudioFlywheelMetricsSource, agent: FlywheelAgentState, days: FlywheelDayRange): Promise<LyteboatTurnMetric[] | undefined> {
  const { startedAt, endedAt } = new StudioCalendar(agent.timeZone).span(days.fromDay, days.toDay)
  try {
    // The reader's range includes its end.
    return await source.metrics.records(startedAt, endedAt - 1, agent.agentId)
  } catch (error: unknown) {
    source.warn(`lyteboat studio api: the turn metrics of ${agent.agentId} from ${days.fromDay} to ${days.toDay} did not read, so its flywheel figures count judged turns only: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}

/**
 * @param turns - the turns an agent started in a span of days.
 * @param agent - the agent, whose time zone cuts the days.
 * @param days - the span.
 * @returns how many of the turns started on each day of the span that has one.
 */
export function studioFlywheelRequestsByDay(turns: readonly LyteboatTurnMetric[], agent: FlywheelAgentState, days: FlywheelDayRange): Map<string, number> {
  const names = studioFlywheelDayNames(days)
  const spans = new StudioCalendar(agent.timeZone).days(days.fromDay, days.toDay)
  const counts = new Map<string, number>()
  for (const turn of turns) {
    const day = names[spans.findIndex(span => turn.startedAt >= span.startedAt && turn.startedAt < span.endedAt)]
    if (day !== undefined) counts.set(day, (counts.get(day) ?? 0) + 1)
  }
  return counts
}

/**
 * @param turns - the turns of a span of days.
 * @returns each tool they called, the most called first and by name among equals.
 */
export function studioFlywheelToolHeat(turns: readonly LyteboatTurnMetric[]): StudioFlywheelToolHeat[] {
  const tools = new Map<string, { callCount: number; errorCount: number }>()
  for (const call of turns.flatMap(turn => turn.tools)) {
    if (call.name === SKILL_LOAD_TOOL) continue
    const tool = tools.get(call.name) ?? { callCount: 0, errorCount: 0 }
    tools.set(call.name, { callCount: tool.callCount + 1, errorCount: tool.errorCount + (call.isError ? 1 : 0) })
  }
  const totalCalls = [...tools.values()].reduce((sum, tool) => sum + tool.callCount, 0)
  return [...tools]
    .map(([name, { callCount, errorCount }]) => ({ name, callCount, share: callCount / totalCalls, errorCount, errorRate: errorCount / callCount }))
    .sort((left, right) => right.callCount - left.callCount || (left.name < right.name ? -1 : 1))
}
