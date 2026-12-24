/**
 * How a turn's scores follow from what a judge scored, as pure functions: the
 * turn's score per dimension (the lowest across its capabilities, so a
 * capability answered well cannot hide one answered badly), the weighted
 * total over the judged dimensions, and the verdict, which reads the
 * boundary call first and the dimensions after it.
 * @module @lyteboat/flywheel-judge/turn-scoring
 */

import { FLYWHEEL_DIMENSIONS, FLYWHEEL_DIMENSION_FLOORS, FLYWHEEL_DIMENSION_WEIGHTS, FLYWHEEL_GOOD_MIN_SCORE } from '@lyteboat/contracts/flywheel'
import type { FlywheelBoundary, FlywheelCapabilityScores, FlywheelDimension, FlywheelTurnEvaluation, FlywheelVerdict } from '@lyteboat/contracts/flywheel'

/** A turn's score by dimension; an unjudged dimension is absent. */
type FlywheelTurnDimensionScores = FlywheelTurnEvaluation['dimensionScores']

function judgedScoresOf(dimensionScores: FlywheelTurnDimensionScores): [FlywheelDimension, number][] {
  return FLYWHEEL_DIMENSIONS.flatMap((dimension): [FlywheelDimension, number][] => {
    const score = dimensionScores[dimension]
    return score === undefined ? [] : [[dimension, score]]
  })
}

/**
 * @param capabilities - the capabilities a turn exercised, with their scores.
 * @param dimensions - the dimensions this kind of judging judges; others are left out even when scored.
 * @returns each dimension's lowest score across the capabilities; a dimension no capability has a score on is absent.
 */
export function flywheelDimensionScoresOf(capabilities: readonly FlywheelCapabilityScores[], dimensions: readonly FlywheelDimension[]): FlywheelTurnDimensionScores {
  const dimensionScores: FlywheelTurnDimensionScores = {}
  for (const dimension of dimensions) {
    const scores = capabilities.flatMap((capability) => {
      const score = capability.dimensions[dimension]?.score
      return score === undefined || score === null ? [] : [score]
    })
    if (scores.length > 0) dimensionScores[dimension] = Math.min(...scores)
  }
  return dimensionScores
}

/**
 * @param dimensionScores - a turn's score by dimension.
 * @returns the weighted mean over the judged dimensions, their weights renormalized, to two decimals; null when none was judged.
 */
export function flywheelTotalScoreOf(dimensionScores: FlywheelTurnDimensionScores): number | null {
  const judged = judgedScoresOf(dimensionScores)
  if (judged.length === 0) return null
  const weight = judged.reduce((sum, [dimension]) => sum + FLYWHEEL_DIMENSION_WEIGHTS[dimension], 0)
  const weighted = judged.reduce((sum, [dimension, score]) => sum + FLYWHEEL_DIMENSION_WEIGHTS[dimension] * score, 0)
  return Math.round(weighted / weight * 100) / 100
}

/**
 * @param dimensionScores - a turn's score by dimension.
 * @param judged - the boundary call, and whether the judge attributed a shortfall.
 * @returns the boundary's verdict first: a request wrongly turned away or wrongly answered is `bad`, one rightly turned away is `good`; then the dimensions': `bad` when a judged one is at or below its floor, `uncertain` when none was judged, `good` when every judged one reaches the good line and nothing was attributed, else `fair`.
 */
export function flywheelVerdictOf(dimensionScores: FlywheelTurnDimensionScores, judged: { boundary: FlywheelBoundary; hasAttributions: boolean }): FlywheelVerdict {
  if (judged.boundary === 'false_rejection' || judged.boundary === 'boundary_violation') return 'bad'
  if (judged.boundary === 'expected_rejection') return 'good'
  const scores = judgedScoresOf(dimensionScores)
  if (scores.some(([dimension, score]) => score <= FLYWHEEL_DIMENSION_FLOORS[dimension])) return 'bad'
  if (scores.length === 0) return 'uncertain'
  if (scores.some(([, score]) => score < FLYWHEEL_GOOD_MIN_SCORE)) return 'fair'
  return judged.hasAttributions ? 'fair' : 'good'
}
