/**
 * The span of the same length right before a span, for the page to compare
 * against. There is none to compare while the span asked for still reaches
 * today, or when the earlier span starts before the agent's first judged day.
 * @module @lyteboat/flywheel-store/insight-previous-period
 */

import type { Kysely } from 'kysely'
import type { FlywheelDayRange, FlywheelInsightPreviousPeriod } from '@lyteboat/contracts/flywheel'
import type { FlywheelTables } from './flywheel-tables.ts'
import type { FlywheelInsightCapabilityIndex } from './insight-capability-index.ts'
import { readFlywheelFirstDay } from './insight-daily.ts'
import { previousFlywheelDayRange } from './insight-day-spans.ts'
import { flywheelMeanOf, flywheelScoreAggregates } from './insight-score-summary.ts'
import { isFlywheelOutcomeAccepted } from './insight-turn-rows.ts'

/**
 * @param db - the handle.
 * @param span - the agent and the span asked for.
 * @param today - today in the agent's time zone.
 * @param capabilities - the agent's capabilities.
 * @returns the span before it: its judged turns, their mean, and per capability the turns that count under it as a span's capabilities count them; null when there is none to compare.
 */
export async function readFlywheelInsightPreviousPeriod(db: Kysely<FlywheelTables>, span: FlywheelDayRange & { agentId: string }, today: string, capabilities: FlywheelInsightCapabilityIndex): Promise<FlywheelInsightPreviousPeriod | null> {
  if (span.toDay >= today) return null
  const firstDay = await readFlywheelFirstDay(db, span.agentId)
  const previous = previousFlywheelDayRange(span)
  if (firstDay === undefined || previous.fromDay < firstDay) return null
  const groups = await db.selectFrom('flywheel_turn_evaluations')
    .select(({ fn }) => ['capability_id', 'outcome', fn.countAll<number>().as('turns'), flywheelScoreAggregates.scoredCount.as('scored'), flywheelScoreAggregates.scoreSum.as('score_sum')])
    .where('agent_id', '=', span.agentId)
    .where('day', '>=', previous.fromDay)
    .where('day', '<=', previous.toDay)
    .groupBy(['capability_id', 'outcome'])
    .execute()
  let evaluatedTurns = 0
  let scoredCount = 0
  let scoreSum = 0
  const capabilityCounts: { [capabilityId: string]: number } = {}
  for (const group of groups) {
    const turns = Number(group.turns)
    evaluatedTurns += turns
    scoredCount += Number(group.scored)
    scoreSum += Number(group.score_sum ?? 0)
    const capabilityId = capabilities.canonicalId(group.capability_id)
    if (capabilityId !== undefined && isFlywheelOutcomeAccepted(group.outcome)) capabilityCounts[capabilityId] = (capabilityCounts[capabilityId] ?? 0) + turns
  }
  return { ...previous, evaluatedTurns, mean: flywheelMeanOf(scoreSum, scoredCount), capabilityCounts }
}
