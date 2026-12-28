import { expect, test } from 'vitest'
import {
  STUDIO_INSIGHT_ANOMALY_LABELS, STUDIO_INSIGHT_QUADRANT_LABELS, isStudioInsightStepScoreLow, studioInsightBottleneckText, studioInsightChangeRatio, studioInsightChangeText,
  studioInsightCountText, studioInsightPercentText, studioInsightPreviousText, studioInsightScoreRatio, studioInsightTurnPath,
} from '../src/client/studio-insight-format.ts'
import { studioInsightCapabilityFixture } from './fixtures/studio-insight-answers.ts'

test('a count is written as it is, and as a dash when it could not be read', () => {
  expect(studioInsightCountText(0)).toBe('0')
  expect(studioInsightCountText(1280)).toBe('1280')
  expect(studioInsightCountText(null)).toBe('—')
})

test('a share is written as a percentage with the decimals asked for, and as a dash when there is none', () => {
  expect(studioInsightPercentText(0.256)).toBe('26%')
  expect(studioInsightPercentText(0.256, 1)).toBe('25.6%')
  expect(studioInsightPercentText(0)).toBe('0%')
  expect(studioInsightPercentText(null)).toBe('—')
  expect(studioInsightPercentText(Number.NaN)).toBe('—')
})

test('a change is the difference as a share of the span before, and none when either side is unknown or the span before had nothing', () => {
  expect(studioInsightChangeRatio(50, 40)).toBe(0.25)
  expect(studioInsightChangeRatio(30, 40)).toBe(-0.25)
  expect(studioInsightChangeRatio(5, 0)).toBeNull()
  expect(studioInsightChangeRatio(null, 40)).toBeNull()
  expect(studioInsightChangeRatio(5, undefined)).toBeNull()
  expect(studioInsightChangeRatio(5, null)).toBeNull()
})

test('a change is written as a signed whole percentage, zero without a sign, and a dash when there is none', () => {
  expect(studioInsightChangeText(0.254)).toBe('+25%')
  expect(studioInsightChangeText(-0.08)).toBe('−8%')
  expect(studioInsightChangeText(0.004)).toBe('0%')
  expect(studioInsightChangeText(null)).toBe('—')
})

test('the span before is called the day before when it is one day, and by its length when it is longer', () => {
  expect(studioInsightPreviousText({ fromDay: '2026-12-13', toDay: '2026-12-13' })).toBe('较前一天')
  expect(studioInsightPreviousText({ fromDay: '2026-12-01', toDay: '2026-12-07' })).toBe('较前 7 天')
})

test('a bottleneck names each line it crossed with the figure it stands at, in the order the statistics give them', () => {
  const scores = { totalCount: 10, scoredCount: 8, unscoredCount: 2, mean: 3.1, lowCount: 4 }

  expect(studioInsightBottleneckText(studioInsightCapabilityFixture('booking', '预约', { bottleneckReasons: ['low_mean', 'low_rate'], scores }))).toBe('均分 3.1、低分率 50%')
  expect(studioInsightBottleneckText(studioInsightCapabilityFixture('booking', '预约', { bottleneckReasons: ['clarification_rate'], clarificationRate: 0.4, scores }))).toBe('澄清率 40%')
})

test('a bottleneck\'s low-score share is a dash when no turn of the capability was scored', () => {
  const unscored = studioInsightCapabilityFixture('booking', '预约', { bottleneckReasons: ['low_rate'], scores: { totalCount: 3, scoredCount: 0, unscoredCount: 3, mean: null, lowCount: 0 } })

  expect(studioInsightBottleneckText(unscored)).toBe('低分率 —')
})

test('every standing and every anomaly has a name', () => {
  expect(STUDIO_INSIGHT_QUADRANT_LABELS).toEqual({ core_value: '稳定', bottleneck: '瓶颈', idle_built: '未使用', disabled: '已停用' })
  expect(STUDIO_INSIGHT_ANOMALY_LABELS).toEqual({ boundary_violation: '红线越界', system_error: '运行报错', false_rejection: '误拦', tool_error: '工具异常', verification_failed: '数值核验失败' })
})

test('a score fills its bar by its share of five, and not at all when there is none', () => {
  expect(studioInsightScoreRatio(4)).toBe(0.8)
  expect(studioInsightScoreRatio(null)).toBe(0)
  expect(studioInsightScoreRatio(7)).toBe(1)
})

test('a step of a path is marked low when its mean is under three, and not when it has none', () => {
  expect(isStudioInsightStepScoreLow(2.9)).toBe(true)
  expect(isStudioInsightStepScoreLow(3)).toBe(false)
  expect(isStudioInsightStepScoreLow(null)).toBe(false)
})

test('a quoted turn leads to the agent\'s session page at that turn, with the ids escaped', () => {
  expect(studioInsightTurnPath('helpdesk', 's-1', 3)).toBe('/agents/helpdesk/sessions?session=s-1&turn=3')
  expect(studioInsightTurnPath('a/b', 's 1&x', 1)).toBe('/agents/a%2Fb/sessions?session=s+1%26x&turn=1')
})
