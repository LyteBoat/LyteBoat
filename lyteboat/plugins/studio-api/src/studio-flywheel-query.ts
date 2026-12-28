/**
 * What a flywheel endpoint's call names: the agent, a day, a span of days, a
 * month; and whether a scoring process would do what a call asks for. An
 * agent the flywheel's store does not know is `not_found`; a
 * malformed day or month, a span that runs backwards, and one longer than
 * {@link STUDIO_FLYWHEEL_MAX_DAYS} are `invalid_request`. A day is a calendar
 * name only; which instants it covers, and which day a time falls on, is for
 * the `StudioCalendar` of the agent's time zone to say.
 * @module @lyteboat/studio-api/studio-flywheel-query
 */

import type { FlywheelAgentState, FlywheelDayRange } from '@lyteboat/contracts/flywheel'
import { STUDIO_FLYWHEEL_MAX_DAYS, type StudioFlywheelUnscorableAnswer, type StudioFlywheelUnscorableReason } from '@lyteboat/contracts/studio-flywheel'
import type { FlywheelStoreAgents } from '@lyteboat/flywheel-store/agents'
import { StudioApiError } from './studio-api-router.ts'
import { isStudioDay, studioDayAfter, studioDayCount } from './studio-calendar.ts'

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
 * @param agent - an agent's scoring state.
 * @param now - the time.
 * @param workerStaleMs - how old a scoring process's heartbeat may be.
 * @returns whether a scoring process serves the agent: one that stopped cleanly has no heartbeat, one that died has a heartbeat that grows old.
 */
export function isStudioFlywheelAgentServed(agent: FlywheelAgentState, now: number, workerStaleMs: number): boolean {
  return agent.heartbeatAt !== undefined && now - agent.heartbeatAt < workerStaleMs
}

/** The refusal of work only a scoring process does; its body says which of the reasons it is, so a page can tell a person what to change. */
class StudioFlywheelUnscorableError extends StudioApiError {
  constructor(private readonly reason: StudioFlywheelUnscorableReason, message: string) {
    super('precondition_failed', message)
  }

  override body(): StudioFlywheelUnscorableAnswer {
    return { error: { code: this.code, message: this.message, reason: this.reason } }
  }
}

/**
 * Refuse a request for work only a scoring process does (a deep review, an
 * eval case draft, scoring a day again) when nothing would do it.
 * @param agent - an agent's scoring state.
 * @param now - the time.
 * @param workerStaleMs - how old a scoring process's heartbeat may be.
 * @throws `precondition_failed`, with its reason in the body, when the agent's scoring is turned off (`scoring_off`), the agent cannot be judged (`no_judge_model`), or no scoring process serves it (`not_served`).
 */
export function assertStudioFlywheelAgentScorable(agent: FlywheelAgentState, now: number, workerStaleMs: number): void {
  if (!agent.enabled) throw new StudioFlywheelUnscorableError('scoring_off', `scoring is turned off for agent ${agent.agentId}; turn it on first`)
  if (agent.blockedReason !== undefined) throw new StudioFlywheelUnscorableError('no_judge_model', `agent ${agent.agentId} cannot be judged: ${agent.blockedReason}`)
  if (!isStudioFlywheelAgentServed(agent, now, workerStaleMs)) {
    throw new StudioFlywheelUnscorableError('not_served', `no scoring process serves agent ${agent.agentId}, so nothing would do the work; start lyteboat flywheel with this agent`)
  }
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
  return { fromDay: studioDayAfter(lastDay, 1 - count), toDay: lastDay }
}
