import { expect, test } from 'vitest'
import { FLYWHEEL_AUTO_DIMENSIONS, FLYWHEEL_LOW_SCORE_BELOW, FLYWHEEL_MAX_SCORE, FLYWHEEL_VERDICTS } from '@lyteboat/contracts/flywheel'
import {
  STUDIO_FLYWHEEL_LOW_TURN_BELOW, STUDIO_SCORING_MAX_SCORE, STUDIO_SCORING_VERDICT_LABELS, STUDIO_SCORING_VERDICT_TONES,
  hasStudioFlywheelScoreDropped, hasStudioFlywheelScoreGained, isStudioFlywheelScoreLow, studioAutoScoreDimensionsText, studioFlywheelScoreDeltaText, studioScoringTotalText,
} from '../src/client/studio-flywheel-scoring.ts'

test('the pages\' rubric repeats the flywheel\'s: the automatically judged dimensions in order, the scale, the low line, and the verdicts', () => {
  const numbered = Object.fromEntries(FLYWHEEL_AUTO_DIMENSIONS.map((dimension, index) => [dimension, index + 1]))

  expect(studioAutoScoreDimensionsText(numbered)).toBe('任务解决 1/5 · 结果忠实 2/5 · 技能匹配 3/5')
  expect(STUDIO_SCORING_MAX_SCORE).toBe(FLYWHEEL_MAX_SCORE)
  expect(STUDIO_FLYWHEEL_LOW_TURN_BELOW).toBe(FLYWHEEL_LOW_SCORE_BELOW)
  expect(Object.keys(STUDIO_SCORING_VERDICT_LABELS).sort()).toEqual([...FLYWHEEL_VERDICTS].sort())
  expect(Object.keys(STUDIO_SCORING_VERDICT_TONES).sort()).toEqual([...FLYWHEEL_VERDICTS].sort())
})

test('a score is written with one decimal, a dimension as a share of five, and a missing one as a dash', () => {
  expect(studioScoringTotalText(4.25)).toBe('4.3')
  expect(studioScoringTotalText(null)).toBe('—')
  expect(studioAutoScoreDimensionsText({ task_resolution: 4, skill_match: 5 })).toBe('任务解决 4/5 · 结果忠实 — · 技能匹配 5/5')
  expect(studioAutoScoreDimensionsText({ task_resolution: 3.6 })).toBe('任务解决 4/5 · 结果忠实 — · 技能匹配 —')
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
