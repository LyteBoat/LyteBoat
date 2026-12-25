/**
 * One agent's judged turns day by day: the trend over a span, the days of a
 * month that hold something, and the latest day with a judged turn. A day
 * has a report when one attempt at it completed.
 * @module @lyteboat/flywheel-store/insight-daily
 */

import type { Kysely } from 'kysely'
import type { FlywheelDayRange, FlywheelInsightCalendarDay, FlywheelInsightTrendPoint } from '@lyteboat/contracts/flywheel'
import type { FlywheelTables } from './flywheel-tables.ts'
import { flywheelDaysOf, flywheelMonthRange } from './insight-day-spans.ts'
import { flywheelMeanOf, flywheelScoreAggregates } from './insight-score-summary.ts'

/** One day's judged turns. */
interface FlywheelDayTally {
  evaluatedCount: number
  score: number | null
}

async function readFlywheelDayTallies(db: Kysely<FlywheelTables>, agentId: string, days: FlywheelDayRange): Promise<Map<string, FlywheelDayTally>> {
  const rows = await db.selectFrom('flywheel_turn_evaluations')
    .select(({ fn }) => ['day', fn.countAll<number>().as('turns'), flywheelScoreAggregates.scoredCount.as('scored'), flywheelScoreAggregates.scoreSum.as('score_sum')])
    .where('agent_id', '=', agentId)
    .where('day', '>=', days.fromDay)
    .where('day', '<=', days.toDay)
    .groupBy('day')
    .execute()
  return new Map(rows.map(row => [row.day, { evaluatedCount: Number(row.turns), score: flywheelMeanOf(Number(row.score_sum ?? 0), Number(row.scored)) }]))
}

async function readFlywheelReportDays(db: Kysely<FlywheelTables>, agentId: string, days: FlywheelDayRange): Promise<Set<string>> {
  const rows = await db.selectFrom('flywheel_daily_reports')
    .select('day')
    .distinct()
    .where('agent_id', '=', agentId)
    .where('day', '>=', days.fromDay)
    .where('day', '<=', days.toDay)
    .where('status', '=', 'completed')
    .execute()
  return new Set(rows.map(row => row.day))
}

/**
 * @param db - the handle.
 * @param agentId - the agent.
 * @param days - the span.
 * @returns one point for every day of the span, oldest first.
 */
export async function readFlywheelInsightTrends(db: Kysely<FlywheelTables>, agentId: string, days: FlywheelDayRange): Promise<FlywheelInsightTrendPoint[]> {
  const tallies = await readFlywheelDayTallies(db, agentId, days)
  const reportDays = await readFlywheelReportDays(db, agentId, days)
  return flywheelDaysOf(days).map((day) => {
    const tally = tallies.get(day)
    return { day, evaluatedCount: tally?.evaluatedCount ?? 0, score: tally?.score ?? null, hasReport: reportDays.has(day) }
  })
}

/**
 * @param db - the handle.
 * @param agentId - the agent.
 * @param month - `YYYY-MM`.
 * @returns the month's days that have a judged turn or a completed report, oldest first.
 */
export async function readFlywheelInsightCalendar(db: Kysely<FlywheelTables>, agentId: string, month: string): Promise<FlywheelInsightCalendarDay[]> {
  const days = flywheelMonthRange(month)
  const tallies = await readFlywheelDayTallies(db, agentId, days)
  const reportDays = await readFlywheelReportDays(db, agentId, days)
  return [...new Set([...tallies.keys(), ...reportDays])].sort()
    .map(day => ({ day, evaluatedTurns: tallies.get(day)?.evaluatedCount ?? 0, hasReport: reportDays.has(day) }))
}

/**
 * @param db - the handle.
 * @param agentId - the agent.
 * @returns its latest day with a judged turn, or undefined when it has none.
 */
export async function readFlywheelLatestDay(db: Kysely<FlywheelTables>, agentId: string): Promise<string | undefined> {
  const latest = await db.selectFrom('flywheel_turn_evaluations').select(({ fn }) => fn.max('day').as('day')).where('agent_id', '=', agentId).executeTakeFirst()
  return latest?.day ?? undefined
}

/**
 * @param db - the handle.
 * @param agentId - the agent.
 * @returns its first day with a judged turn, or undefined when it has none.
 */
export async function readFlywheelFirstDay(db: Kysely<FlywheelTables>, agentId: string): Promise<string | undefined> {
  const first = await db.selectFrom('flywheel_turn_evaluations').select(({ fn }) => fn.min('day').as('day')).where('agent_id', '=', agentId).executeTakeFirst()
  return first?.day ?? undefined
}
