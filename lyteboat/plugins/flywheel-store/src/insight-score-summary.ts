/**
 * The scores of a group of judged turns, counted the same way in memory and
 * in SQL: a score counts unless the turn's verification call failed, and it
 * is low below the low line.
 * @module @lyteboat/flywheel-store/insight-score-summary
 */

import { sql } from 'kysely'
import { FLYWHEEL_LOW_SCORE_BELOW } from '@lyteboat/contracts/flywheel'
import type { FlywheelScoreSummary } from '@lyteboat/contracts/flywheel'

/** The scores of the turns added to it. */
export class FlywheelScoreTally {
  private totalCount = 0
  private scoredCount = 0
  private scoreSum = 0
  private lowCount = 0

  /** How many turns were added. */
  get turnCount(): number {
    return this.totalCount
  }

  /** @param score - one more turn's score, null when it has none that counts. */
  add(score: number | null): void {
    this.totalCount += 1
    if (score === null) return
    this.scoredCount += 1
    this.scoreSum += score
    if (score < FLYWHEEL_LOW_SCORE_BELOW) this.lowCount += 1
  }

  /** @returns the summary of the turns added so far. */
  summary(): FlywheelScoreSummary {
    return {
      totalCount: this.totalCount,
      scoredCount: this.scoredCount,
      unscoredCount: this.totalCount - this.scoredCount,
      mean: flywheelMeanOf(this.scoreSum, this.scoredCount),
      lowCount: this.lowCount,
    }
  }
}

/**
 * @param scoreSum - the sum of the scores that count.
 * @param scoredCount - how many count.
 * @returns their mean, unrounded; null when none counts.
 */
export function flywheelMeanOf(scoreSum: number, scoredCount: number): number | null {
  return scoredCount === 0 ? null : scoreSum / scoredCount
}

const countedScore = sql<number | null>`case when verification <> 'verification_failed' then score end`

/** A row's score over `flywheel_turn_evaluations` when it counts, null when it has none or its verification call failed: what a listing orders by. */
export const flywheelCountedScore = countedScore

/** The aggregates of a group's scores over `flywheel_turn_evaluations`; a sum is null or a decimal text on some dialects, so read each through `Number`. */
export const flywheelScoreAggregates = {
  scoredCount: sql<number>`count(${countedScore})`,
  scoreSum: sql<number | string | null>`sum(${countedScore})`,
  lowCount: sql<number | string | null>`sum(case when ${countedScore} < ${sql.lit(FLYWHEEL_LOW_SCORE_BELOW)} then 1 else 0 end)`,
}
