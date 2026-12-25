/**
 * The `flywheelStoreInsight` service: what an agent's judged turns say over a
 * span of days. Every answer is computed from the evaluation rows when it is
 * asked for; nothing is summed ahead. A day is `YYYY-MM-DD` in the agent's
 * time zone, as the evaluation rows record it. A candidate capability merged
 * into another is read as its target, through every merge. A session is
 * counted once however many days of the span it has turns in. The request
 * counts and tool calls a page shows beside these are not here: they come
 * from the turn metrics, and whoever serves the page adds them.
 * @module @lyteboat/flywheel-store/insight
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type {
  FlywheelDayRange,
  FlywheelInsightAlignment,
  FlywheelInsightCalendarDay,
  FlywheelInsightDemands,
  FlywheelInsightFleet,
  FlywheelInsightPaths,
  FlywheelInsightTrendPoint,
} from '@lyteboat/contracts/flywheel'
import type { FlywheelDatabase } from './flywheel-database.ts'
import { sharedFlywheelDatabase } from './shared-flywheel-database.ts'

/** One agent's span of days, and the time it is asked at. */
export interface FlywheelInsightQuery extends FlywheelDayRange {
  agentId: string
  /** The time (epoch ms); it decides which day is today. */
  now: number
}

/** The `flywheelStoreInsight` service. */
export interface FlywheelStoreInsight {
  /**
   * @param query - the agent and the span.
   * @returns the span's totals, capabilities by quadrant, funnel, session depth, turned-away turns, handoffs, anomalies, transitions, new demands, and the span before it; all zero and empty for an agent or a span without judged turns.
   */
  alignment(query: FlywheelInsightQuery): Promise<FlywheelInsightAlignment>
  /**
   * @param query - the agent and the span.
   * @returns the twenty most common paths of the span's sessions, the transitions between capabilities, and what sessions start and end with (the six most common starts).
   */
  paths(query: FlywheelInsightQuery): Promise<FlywheelInsightPaths>
  /**
   * @param query - the agent and the span.
   * @returns the span's new demands by candidate, the most turns first, with every unmerged candidate and every merge target.
   */
  demands(query: FlywheelInsightQuery): Promise<FlywheelInsightDemands>
  /**
   * @param agentId - the agent.
   * @param days - the span.
   * @returns one point for every day of the span, oldest first, a day without judged turns included.
   */
  trends(agentId: string, days: FlywheelDayRange): Promise<FlywheelInsightTrendPoint[]>
  /**
   * @param agentId - the agent.
   * @param month - `YYYY-MM`.
   * @returns the month's days that have a judged turn or a completed report, oldest first.
   */
  calendar(agentId: string, month: string): Promise<FlywheelInsightCalendarDay[]>
  /**
   * @param days - the span.
   * @returns every agent with a judged turn in the span, by id, its turns by primary capability, and the users across them.
   */
  fleetSummary(days: FlywheelDayRange): Promise<FlywheelInsightFleet>
  /**
   * @param agentId - the agent.
   * @returns its latest day with a judged turn, or undefined when it has none.
   */
  latestDay(agentId: string): Promise<string | undefined>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelStoreInsight: FlywheelStoreInsight
  }
}

/** Host service: the statistics over the judged turns. */
export default class FlywheelStoreInsightService extends Service implements FlywheelStoreInsight {
  static inject = ['flywheelStore']
  protected readonly database: FlywheelDatabase

  constructor(ctx: Context) {
    super(ctx, 'flywheelStoreInsight')
    this.database = sharedFlywheelDatabase(ctx)
  }

  alignment(_query: FlywheelInsightQuery): Promise<FlywheelInsightAlignment> {
    throw new Error('not implemented')
  }

  paths(_query: FlywheelInsightQuery): Promise<FlywheelInsightPaths> {
    throw new Error('not implemented')
  }

  demands(_query: FlywheelInsightQuery): Promise<FlywheelInsightDemands> {
    throw new Error('not implemented')
  }

  trends(_agentId: string, _days: FlywheelDayRange): Promise<FlywheelInsightTrendPoint[]> {
    throw new Error('not implemented')
  }

  calendar(_agentId: string, _month: string): Promise<FlywheelInsightCalendarDay[]> {
    throw new Error('not implemented')
  }

  fleetSummary(_days: FlywheelDayRange): Promise<FlywheelInsightFleet> {
    throw new Error('not implemented')
  }

  latestDay(_agentId: string): Promise<string | undefined> {
    throw new Error('not implemented')
  }
}
