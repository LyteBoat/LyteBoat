import { expect, test } from 'vitest'
import {
  FLYWHEEL_AUTO_DIMENSIONS, FLYWHEEL_DIMENSION_FLOORS, FLYWHEEL_DIMENSION_WEIGHTS, FLYWHEEL_DIMENSIONS, FLYWHEEL_GOOD_MIN_SCORE, FLYWHEEL_LOW_SCORE_BELOW,
  FLYWHEEL_MAX_SCORE, FLYWHEEL_VERDICTS,
} from '@lyteboat/contracts/flywheel'
import {
  STUDIO_FLYWHEEL_LOW_TURN_BELOW, STUDIO_SCORING_DIMENSIONS, STUDIO_SCORING_GOOD_MIN_SCORE, STUDIO_SCORING_MAX_SCORE, STUDIO_SCORING_VERDICT_LABELS, STUDIO_SCORING_VERDICT_TONES,
  hasStudioFlywheelScoreDropped, hasStudioFlywheelScoreGained, isStudioFlywheelScoreLow, studioAutoScoreDimensionsText, studioFlywheelScoreDeltaText, studioScoringDimensionText,
  studioScoringDimensionTone, studioScoringRubricText, studioScoringTotalText,
} from '../src/client/studio-flywheel-scoring.ts'

test('the pages\' rubric repeats the flywheel\'s: dimensions in order, floors, weights, the scale, the good line, and the low line', () => {
  expect(STUDIO_SCORING_DIMENSIONS.map(dimension => dimension.key)).toEqual([...FLYWHEEL_DIMENSIONS])
  expect(Object.fromEntries(STUDIO_SCORING_DIMENSIONS.map(dimension => [dimension.key, dimension.floor]))).toEqual(FLYWHEEL_DIMENSION_FLOORS)
  expect(Object.fromEntries(STUDIO_SCORING_DIMENSIONS.map(dimension => [dimension.key, dimension.weight]))).toEqual(FLYWHEEL_DIMENSION_WEIGHTS)
  expect(STUDIO_SCORING_DIMENSIONS.filter(dimension => dimension.autoJudged).map(dimension => dimension.key)).toEqual([...FLYWHEEL_AUTO_DIMENSIONS])
  expect(STUDIO_SCORING_MAX_SCORE).toBe(FLYWHEEL_MAX_SCORE)
  expect(STUDIO_SCORING_GOOD_MIN_SCORE).toBe(FLYWHEEL_GOOD_MIN_SCORE)
  expect(STUDIO_FLYWHEEL_LOW_TURN_BELOW).toBe(FLYWHEEL_LOW_SCORE_BELOW)
  expect(Object.keys(STUDIO_SCORING_VERDICT_LABELS).sort()).toEqual([...FLYWHEEL_VERDICTS].sort())
  expect(Object.keys(STUDIO_SCORING_VERDICT_TONES).sort()).toEqual([...FLYWHEEL_VERDICTS].sort())
})

test('a score is written with one decimal, a dimension as a share of five, and a missing one as a dash', () => {
  expect(studioScoringTotalText(4.25)).toBe('4.3')
  expect(studioScoringTotalText(null)).toBe('—')
  expect(studioScoringDimensionText(3)).toBe('3/5')
  expect(studioScoringDimensionText(undefined)).toBe('—')
  expect(studioAutoScoreDimensionsText({ task_resolution: 4, skill_match: 5 })).toBe('任务解决 4/5 · 结果忠实 — · 技能匹配 5/5')
  expect(studioScoringRubricText()).toBe('满分 5，任务解决 0.4、结果忠实 0.3、技能匹配 0.15、技能遵循 0.15 加权')
})

test('a dimension fails at its floor, warns under the good line, and has no tone when it was not judged', () => {
  const [taskResolution] = STUDIO_SCORING_DIMENSIONS

  expect(studioScoringDimensionTone(taskResolution!, 2)).toBe('err')
  expect(studioScoringDimensionTone(taskResolution!, 3)).toBe('warn')
  expect(studioScoringDimensionTone(taskResolution!, 4)).toBe('ok')
  expect(studioScoringDimensionTone(taskResolution!, null)).toBe('idle')
})

test('a mean is low under 3.5, and two means differ only from half a point', () => {
  expect(isStudioFlywheelScoreLow(3.4)).toBe(true)
  expect(isStudioFlywheelScoreLow(3.5)).toBe(false)
  expect(isStudioFlywheelScoreLow(null)).toBe(false)
  expect(hasStudioFlywheelScoreDropped(-0.5)).toBe(true)
  expect(hasStudioFlywheelScoreDropped(-0.4)).toBe(false)
  expect(hasStudioFlywheelScoreGained(0.5)).toBe(true)
  expect(hasStudioFlywheelScoreGained(null)).toBe(false)
  expect(studioFlywheelScoreDeltaText(0.04)).toBe('0')
  expect(studioFlywheelScoreDeltaText(0.56)).toBe('+0.6')
  expect(studioFlywheelScoreDeltaText(-1)).toBe('−1.0')
})
