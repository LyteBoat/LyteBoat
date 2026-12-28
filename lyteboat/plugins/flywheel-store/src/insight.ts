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
import { flywheelCapabilityOf } from './capability-rows.ts'
import type { FlywheelDatabase } from './flywheel-database.ts'
import { flywheelDayOf } from './flywheel-day.ts'
import { flywheelInsightAnomaliesOf } from './insight-anomalies.ts'
import { countFlywheelBuiltCapabilities, flywheelInsightCapabilitiesOf } from './insight-capabilities.ts'
import { readFlywheelInsightCapabilityIndex } from './insight-capability-index.ts'
import { readFlywheelInsightCalendar, readFlywheelInsightTrends, readFlywheelLatestDay } from './insight-daily.ts'
import { flywheelInsightDemandsOf } from './insight-demands.ts'
import { readFlywheelInsightFleet } from './insight-fleet.ts'
import { flywheelInsightFunnelOf, flywheelInsightTotalsOf } from './insight-funnel.ts'
import { flywheelInsightPathsOf, flywheelInsightSessionDepthOf } from './insight-paths.ts'
import { readFlywheelInsightPreviousPeriod } from './insight-previous-period.ts'
import { flywheelInsightHandoffsOf, readFlywheelInsightRejections } from './insight-rejections.ts'
import { flywheelInsightEntriesOf, flywheelInsightExitsOf } from './insight-session-ends.ts'
import { flywheelInsightTransitionsOf } from './insight-transitions.ts'
import { readFlywheelInsightTurns } from './insight-turn-rows.ts'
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
   * @returns the twenty most common paths of the span's sessions (one step per turn that has a primary capability), the transitions between capabilities, the six most common ways its sessions started, and how they ended.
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
   * @returns every agent the store knows that has a judged turn in the span or an issue, by id, its turns by primary capability, its issues with the span as their window, and the users across them.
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
  private readonly database: FlywheelDatabase

  constructor(ctx: Context) {
    super(ctx, 'flywheelStoreInsight')
    this.database = sharedFlywheelDatabase(ctx)
  }

  async alignment(query: FlywheelInsightQuery): Promise<FlywheelInsightAlignment> {
    const db = this.database.handle()
    const capabilities = await readFlywheelInsightCapabilityIndex(db, query.agentId)
    const turns = await readFlywheelInsightTurns(db, query, capabilities)
    const listed = flywheelInsightCapabilitiesOf(turns, capabilities)
    return {
      agentId: query.agentId,
      fromDay: query.fromDay,
      toDay: query.toDay,
      totals: flywheelInsightTotalsOf(turns),
      capabilities: listed,
      idleBuiltCount: countFlywheelBuiltCapabilities(listed, 'idle_built'),
      bottleneckCount: countFlywheelBuiltCapabilities(listed, 'bottleneck'),
      coreValueCount: countFlywheelBuiltCapabilities(listed, 'core_value'),
      funnel: flywheelInsightFunnelOf(turns, capabilities),
      sessionDepth: flywheelInsightSessionDepthOf(turns),
      rejections: await readFlywheelInsightRejections(db, turns),
      handoffs: flywheelInsightHandoffsOf(turns),
      anomalies: flywheelInsightAnomaliesOf(turns),
      transitions: flywheelInsightTransitionsOf(turns, capabilities),
      newDemands: flywheelInsightDemandsOf(turns, capabilities),
      previousPeriod: await readFlywheelInsightPreviousPeriod(db, query, flywheelDayOf(query.now, this.database.timeZone), capabilities),
    }
  }

  async paths(query: FlywheelInsightQuery): Promise<FlywheelInsightPaths> {
    const db = this.database.handle()
    const capabilities = await readFlywheelInsightCapabilityIndex(db, query.agentId)
    const turns = await readFlywheelInsightTurns(db, query, capabilities)
    return {
      agentId: query.agentId,
      fromDay: query.fromDay,
      toDay: query.toDay,
      paths: flywheelInsightPathsOf(turns, capabilities),
      transitions: flywheelInsightTransitionsOf(turns, capabilities),
      sessionDepth: flywheelInsightSessionDepthOf(turns),
      entryDistribution: flywheelInsightEntriesOf(turns, capabilities),
      exitDistribution: flywheelInsightExitsOf(turns),
    }
  }

  async demands(query: FlywheelInsightQuery): Promise<FlywheelInsightDemands> {
    const db = this.database.handle()
    const capabilities = await readFlywheelInsightCapabilityIndex(db, query.agentId)
    const turns = await readFlywheelInsightTurns(db, query, capabilities, 'new_demands')
    const candidates = capabilities.unmerged.filter(row => row.kind !== 'built')
    const enabledBuilt = capabilities.unmerged.filter(row => row.kind === 'built' && row.enabled === 1)
    return {
      agentId: query.agentId,
      fromDay: query.fromDay,
      toDay: query.toDay,
      totalNewDemandTurns: turns.length,
      demands: flywheelInsightDemandsOf(turns, capabilities),
      candidates: candidates.map(flywheelCapabilityOf),
      mergeTargets: [...candidates, ...enabledBuilt].map(flywheelCapabilityOf),
    }
  }

  async trends(agentId: string, days: FlywheelDayRange): Promise<FlywheelInsightTrendPoint[]> {
    return readFlywheelInsightTrends(this.database.handle(), agentId, days)
  }

  async calendar(agentId: string, month: string): Promise<FlywheelInsightCalendarDay[]> {
    return readFlywheelInsightCalendar(this.database.handle(), agentId, month)
  }

  async fleetSummary(days: FlywheelDayRange): Promise<FlywheelInsightFleet> {
    return readFlywheelInsightFleet(this.database.handle(), days)
  }

  async latestDay(agentId: string): Promise<string | undefined> {
    return readFlywheelLatestDay(this.database.handle(), agentId)
  }
}
