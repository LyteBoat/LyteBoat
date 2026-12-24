/**
 * An agent's token budget. Tokens an attempt used are counted on the agent's
 * row, for the day (in the agent's time zone) and for the minute they were
 * reported in. The day and the minute on the row only move forward: a report
 * stamped earlier than the row's counts toward the day and the minute the
 * row is at, so it never resets them. Tokens an attempt set aside are counted
 * on its job while its lease lasts, so a lease that lapses returns them by
 * itself.
 * @module @lyteboat/flywheel-store/token-budget
 */

import type { Kysely } from 'kysely'
import { FLYWHEEL_RATE_TIER_FACTORS, type FlywheelRateTier } from '@lyteboat/contracts/flywheel'
import { flywheelDayOf, flywheelMinuteOf } from './flywheel-day.ts'
import type { FlywheelAgentsTable, FlywheelTables } from './flywheel-tables.ts'

/**
 * @param rateTier - an agent's rate tier.
 * @returns what the per-minute limit is multiplied by; the daily limit never grows.
 */
export function flywheelRateTierFactor(rateTier: FlywheelRateTier): number {
  return FLYWHEEL_RATE_TIER_FACTORS[rateTier]
}

type FlywheelAgentBudgetColumns = Pick<FlywheelAgentsTable, 'time_zone' | 'budget_day' | 'used_tokens' | 'budget_minute' | 'minute_used_tokens'>

/**
 * @param agent - the agent's budget columns.
 * @param now - the time.
 * @returns the tokens its attempts reported on the day and in the minute of `now`.
 */
export function flywheelSettledTokens(agent: FlywheelAgentBudgetColumns, now: number): { day: number; minute: number } {
  return {
    day: agent.budget_day === flywheelDayOf(now, agent.time_zone) ? agent.used_tokens : 0,
    minute: agent.budget_minute === flywheelMinuteOf(now) ? agent.minute_used_tokens : 0,
  }
}

/**
 * @param db - the handle, or a transaction on it.
 * @param now - the time.
 * @returns by agent, the tokens its running jobs set aside under leases that have not lapsed.
 */
export async function liveFlywheelReservations(db: Kysely<FlywheelTables>, now: number): Promise<Map<string, number>> {
  const rows = await db.selectFrom('flywheel_jobs')
    .select(({ fn }) => ['agent_id', fn.sum<number>('reserved_tokens').as('reserved')])
    .where('status', '=', 'running')
    .where('lease_until', '>', now)
    .groupBy('agent_id')
    .execute()
  return new Map(rows.map(row => [row.agent_id, Number(row.reserved)]))
}

/**
 * Count tokens an attempt used against its agent's day and minute.
 * @param trx - the transaction of the write that reports them.
 * @param agentId - the agent; one the store does not know has no budget to count against.
 * @param usedTokens - what the attempt used.
 * @param now - when it reports them.
 */
export async function chargeFlywheelTokens(trx: Kysely<FlywheelTables>, agentId: string, usedTokens: number, now: number): Promise<void> {
  if (usedTokens <= 0) return
  const agent = await trx.selectFrom('flywheel_agents')
    .select(['time_zone', 'budget_day', 'used_tokens', 'budget_minute', 'minute_used_tokens'])
    .where('agent_id', '=', agentId)
    .executeTakeFirst()
  if (agent === undefined) return
  const day = flywheelDayOf(now, agent.time_zone)
  const minute = flywheelMinuteOf(now)
  // `YYYY-MM-DD` sorts as the days do, and the empty day of a row never charged sorts first.
  const nextDay = day > agent.budget_day
  const nextMinute = minute > agent.budget_minute
  await trx.updateTable('flywheel_agents')
    .set({
      budget_day: nextDay ? day : agent.budget_day,
      used_tokens: (nextDay ? 0 : agent.used_tokens) + usedTokens,
      budget_minute: nextMinute ? minute : agent.budget_minute,
      minute_used_tokens: (nextMinute ? 0 : agent.minute_used_tokens) + usedTokens,
    })
    .where('agent_id', '=', agentId)
    .execute()
}
