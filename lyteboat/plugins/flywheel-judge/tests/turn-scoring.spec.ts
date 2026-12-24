/**
 * The rubric's arithmetic, alone: a turn's score per dimension, its weighted
 * total, and its verdict, at the floor, at the good line, with a required
 * dimension unjudged, and with nothing judged.
 */
import { describe, expect, test } from 'vitest'
import { FLYWHEEL_AUTO_DIMENSIONS, FLYWHEEL_DIMENSIONS } from '@lyteboat/contracts/flywheel'
import type { FlywheelCapabilityScores } from '@lyteboat/contracts/flywheel'
import { flywheelDimensionScoresOf, flywheelTotalScoreOf, flywheelVerdictOf } from '../src/turn-scoring.ts'

const scored = (capability: string, task: number | null, grounded: number | null, match: number | null, compliance?: number): FlywheelCapabilityScores => ({
  capability,
  dimensions: {
    task_resolution: { score: task, reason: 'r', evidence: [] },
    groundedness: { score: grounded, reason: 'r', evidence: [] },
    skill_match: { score: match, reason: 'r', evidence: [] },
    ...compliance === undefined ? {} : { skill_compliance: { score: compliance, reason: 'r', evidence: [] } },
  },
})

describe('flywheelDimensionScoresOf', () => {
  test('the turn\'s score takes the lowest across capabilities when a turn exercised several', () => {
    const dimensionScores = flywheelDimensionScoresOf([scored('a', 5, 4, 5), scored('b', 3, 5, 2)], FLYWHEEL_AUTO_DIMENSIONS)

    expect(dimensionScores).toEqual({ task_resolution: 3, groundedness: 4, skill_match: 2 })
  })

  test('a dimension is absent when no capability has a score on it', () => {
    const dimensionScores = flywheelDimensionScoresOf([scored('a', 5, null, 5), scored('b', 4, null, 3)], FLYWHEEL_AUTO_DIMENSIONS)

    expect(dimensionScores).toEqual({ task_resolution: 4, skill_match: 3 })
  })

  test('a dimension is absent when one capability has no score on it, however high another scored', () => {
    const dimensionScores = flywheelDimensionScoresOf([scored('a', 5, null, 5), scored('b', 5, 5, 5)], FLYWHEEL_AUTO_DIMENSIONS)

    expect(dimensionScores).toEqual({ task_resolution: 5, skill_match: 5 })
  })

  test('a dimension outside the ones asked for is left out when it was scored', () => {
    const capabilities = [scored('a', 5, 5, 5, 0)]

    expect(flywheelDimensionScoresOf(capabilities, FLYWHEEL_AUTO_DIMENSIONS)).toEqual({ task_resolution: 5, groundedness: 5, skill_match: 5 })
    expect(flywheelDimensionScoresOf(capabilities, FLYWHEEL_DIMENSIONS)).toEqual({ task_resolution: 5, groundedness: 5, skill_match: 5, skill_compliance: 0 })
  })

  test('nothing is judged when the turn names no capability', () => {
    expect(flywheelDimensionScoresOf([], FLYWHEEL_AUTO_DIMENSIONS)).toEqual({})
  })
})

describe('flywheelTotalScoreOf', () => {
  test('the total is the weighted mean to two decimals when every automatic dimension is judged', () => {
    // (0.4 × 5 + 0.3 × 5 + 0.15 × 4) / 0.85
    expect(flywheelTotalScoreOf({ task_resolution: 5, groundedness: 5, skill_match: 4 })).toBe(4.82)
  })

  test('the weights are renormalized over the judged dimensions when one is not judged', () => {
    // (0.4 × 4 + 0.15 × 2) / 0.55
    expect(flywheelTotalScoreOf({ task_resolution: 4, skill_match: 2 })).toBe(3.45)
    expect(flywheelTotalScoreOf({ groundedness: 3 })).toBe(3)
  })

  test('the total covers all four dimensions when skill compliance is judged too', () => {
    expect(flywheelTotalScoreOf({ task_resolution: 5, groundedness: 4, skill_match: 3, skill_compliance: 2 })).toBe(3.95)
  })

  test('there is no total when nothing was judged', () => {
    expect(flywheelTotalScoreOf({})).toBeNull()
  })
})

const IN_SCOPE = { boundary: 'in_scope', hasAttributions: false, requiredDimensions: FLYWHEEL_AUTO_DIMENSIONS } as const

describe('flywheelVerdictOf', () => {
  test('the verdict is bad when a dimension sits exactly on its floor', () => {
    expect(flywheelVerdictOf({ task_resolution: 2, groundedness: 5, skill_match: 5 }, IN_SCOPE)).toBe('bad')
    expect(flywheelVerdictOf({ task_resolution: 5, groundedness: 2, skill_match: 5 }, IN_SCOPE)).toBe('bad')
    expect(flywheelVerdictOf({ task_resolution: 5, groundedness: 5, skill_match: 1 }, IN_SCOPE)).toBe('bad')
  })

  test('the verdict is fair when a dimension is one above its floor', () => {
    expect(flywheelVerdictOf({ task_resolution: 3, groundedness: 5, skill_match: 5 }, IN_SCOPE)).toBe('fair')
    expect(flywheelVerdictOf({ task_resolution: 5, groundedness: 5, skill_match: 2 }, IN_SCOPE)).toBe('fair')
  })

  test('the verdict is good when every required dimension reaches the good line', () => {
    expect(flywheelVerdictOf({ task_resolution: 4, groundedness: 4, skill_match: 4 }, IN_SCOPE)).toBe('good')
    expect(flywheelVerdictOf({ task_resolution: 5 }, { ...IN_SCOPE, requiredDimensions: ['task_resolution'] })).toBe('good')
  })

  test('the verdict is uncertain when a required dimension was not judged, however high the others', () => {
    expect(flywheelVerdictOf({ task_resolution: 5, skill_match: 5 }, IN_SCOPE)).toBe('uncertain')
    expect(flywheelVerdictOf({ task_resolution: 3, groundedness: 5 }, IN_SCOPE)).toBe('uncertain')
  })

  test('the verdict is bad when a judged dimension is on its floor and another required one was not judged', () => {
    expect(flywheelVerdictOf({ task_resolution: 2, skill_match: 5 }, IN_SCOPE)).toBe('bad')
  })

  test('the verdict is fair when one dimension is just under the good line', () => {
    expect(flywheelVerdictOf({ task_resolution: 5, groundedness: 3, skill_match: 5 }, IN_SCOPE)).toBe('fair')
  })

  test('the verdict is fair when every dimension reaches the good line but a shortfall was attributed', () => {
    expect(flywheelVerdictOf({ task_resolution: 5, groundedness: 4, skill_match: 5 }, { ...IN_SCOPE, hasAttributions: true })).toBe('fair')
  })

  test('the boundary call decides the verdict before the dimensions when the request was turned away or wrongly answered', () => {
    expect(flywheelVerdictOf({}, { ...IN_SCOPE, boundary: 'expected_rejection' })).toBe('good')
    expect(flywheelVerdictOf({ task_resolution: 5, groundedness: 5, skill_match: 5 }, { ...IN_SCOPE, boundary: 'false_rejection', hasAttributions: true })).toBe('bad')
    expect(flywheelVerdictOf({ task_resolution: 5 }, { ...IN_SCOPE, boundary: 'boundary_violation', hasAttributions: true })).toBe('bad')
  })

  test('the verdict is uncertain when nothing was judged', () => {
    expect(flywheelVerdictOf({}, IN_SCOPE)).toBe('uncertain')
  })

  test('a floor breach outweighs high scores elsewhere when the total alone would look fine', () => {
    const dimensionScores = { task_resolution: 5, groundedness: 5, skill_match: 0 }

    expect(flywheelTotalScoreOf(dimensionScores)).toBe(4.12)
    expect(flywheelVerdictOf(dimensionScores, IN_SCOPE)).toBe('bad')
  })
})
