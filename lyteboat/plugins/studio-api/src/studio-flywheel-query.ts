/**
 * What a flywheel endpoint's call names: the agent, a day, a span of days, a
 * month. An agent the flywheel's store does not know is `not_found`; a
 * malformed day or month, a span that runs backwards, and one longer than
 * {@link STUDIO_FLYWHEEL_MAX_DAYS} are `invalid_request`. A day is a calendar
 * name only; which instants it covers is the agent's time zone's to say.
 * @module @lyteboat/studio-api/studio-flywheel-query
 */

import type { FlywheelAgentState, FlywheelDayRange } from '@lyteboat/contracts/flywheel'
import { STUDIO_FLYWHEEL_MAX_DAYS } from '@lyteboat/contracts/studio-flywheel'
import type { FlywheelStoreAgents } from '@lyteboat/flywheel-store/agents'
import { StudioApiError } from './studio-api-router.ts'
import { isStudioDay, studioDayCount } from './studio-calendar.ts'

const DAY_MS = 86_400_000

/**
 * @param agents - the flywheel's agents.
 * @param agentId - the agent a call names.
 * @param now - the time its state is read at.
 * @returns the agent's scoring state.
 * @throws `not_found` when the store does not know the agent.
 */
export async function studioFlywheelAgentOf(agents: FlywheelStoreAgents, agentId: string, now = Date.now()): Promise<FlywheelAgentState> {
  const agent = (await agents.list(now)).find(candidate => candidate.agentId === agentId)
  if (agent === undefined) throw new StudioApiError('not_found', `the flywheel knows no agent ${agentId}`)
  return agent
}

/**
 * @param query - a call's query.
 * @returns the `agent` parameter; empty when absent, which no agent is named.
 */
export function studioFlywheelAgentIdOf(query: URLSearchParams): string {
  return query.get('agent') ?? ''
}

/**
 * @param day - a text.
 * @param name - what the text is, for the refusal.
 * @returns the text, when it is a day.
 */
export function studioFlywheelDay(day: string, name: string): string {
  if (!isStudioDay(day)) throw new StudioApiError('invalid_request', `${name} must be a day, YYYY-MM-DD`)
  return day
}

/**
 * @param query - a call's query.
 * @returns the span its `from` and `to` name.
 */
export function studioFlywheelDayRangeOf(query: URLSearchParams): FlywheelDayRange {
  const range = { fromDay: studioFlywheelDay(query.get('from') ?? '', 'from'), toDay: studioFlywheelDay(query.get('to') ?? '', 'to') }
  const count = studioDayCount(range.fromDay, range.toDay)
  if (count < 1) throw new StudioApiError('invalid_request', 'to must not be before from')
  if (count > STUDIO_FLYWHEEL_MAX_DAYS) throw new StudioApiError('invalid_request', `the range must not be longer than ${String(STUDIO_FLYWHEEL_MAX_DAYS)} days`)
  return range
}

/**
 * @param query - a call's query.
 * @returns its `month`, and the month's first and last day.
 */
export function studioFlywheelMonthOf(query: URLSearchParams): FlywheelDayRange & { month: string } {
  const month = query.get('month') ?? ''
  const fromDay = `${month}-01`
  if (!/^\d{4}-\d{2}$/u.test(month) || !isStudioDay(fromDay)) throw new StudioApiError('invalid_request', 'month must be a month, YYYY-MM')
  const [year, monthOfYear] = month.split('-').map(Number)
  // Day 0 of the next month is this month's last day.
  const toDay = new Date(Date.UTC(year ?? 0, monthOfYear ?? 0, 0)).toISOString().slice(0, 10)
  return { month, fromDay, toDay }
}

/**
 * @param lastDay - the span's last day.
 * @param count - how many days the span covers.
 * @returns the span.
 */
export function studioFlywheelDaysEndingAt(lastDay: string, count: number): FlywheelDayRange {
  return { fromDay: new Date(Date.parse(`${lastDay}T00:00:00Z`) - (count - 1) * DAY_MS).toISOString().slice(0, 10), toDay: lastDay }
}

/**
 * @param range - a span of days.
 * @returns the name of each of its days, oldest first.
 */
export function studioFlywheelDayNames({ fromDay, toDay }: FlywheelDayRange): string[] {
  const first = Date.parse(`${fromDay}T00:00:00Z`)
  return Array.from({ length: studioDayCount(fromDay, toDay) }, (_, index) => new Date(first + index * DAY_MS).toISOString().slice(0, 10))
}

/**
 * @param timeZone - an IANA time zone name.
 * @param at - a time (epoch ms).
 * @returns the day that time falls on there.
 */
export function studioFlywheelDayAt(timeZone: string, at: number): string {
  // The en-CA date is written YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}
