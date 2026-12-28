import { expect, test } from 'vitest'
import { studioInsightFunnelSteps } from '../src/client/studio-insight-funnel-steps.ts'
import { studioInsightAlignmentFixture } from './fixtures/studio-insight-answers.ts'

test('the funnel has five empty steps while the statistics are on their way', () => {
  const steps = studioInsightFunnelSteps(null)

  expect(steps.map(step => step.label)).toEqual(['均分', '总请求', '受理', '命中能力', '有效交付'])
  expect(steps.every(step => step.value === '—' && step.ratio === 0 && step.losses.length === 0 && step.delta === undefined)).toBe(true)
})

test('the funnel writes the mean with its change, the requests with theirs, and each later step with its share of the requests and what it lost', () => {
  const [mean, requests, accepted, matched, delivered] = studioInsightFunnelSteps(studioInsightAlignmentFixture())

  expect(mean).toMatchObject({ label: '均分', value: '3.9', unit: '/ 5', delta: '较前一天 +0.3', deltaDown: false, losses: [] })
  expect(mean?.ratio).toBeCloseTo(0.78)
  expect(requests).toEqual({
    label: '总请求', value: '50', delta: '较前一天 +25%', deltaDown: false, ratio: 1,
    losses: [{ label: '未受理', count: 4, filter: { stage: 'rejected' } }, { label: '运行报错', count: 2, filter: { stage: 'run_error' } }, { label: '未评分', count: 10 }],
  })
  expect(accepted).toEqual({
    label: '受理', share: '68.0%', value: '34', deltaDown: false, ratio: 0.68,
    losses: [{ label: '新需求', count: 3, filter: { stage: 'new_demand' } }, { label: '没有对应能力', count: 1, filter: { stage: 'unmatched' } }],
  })
  expect(matched).toEqual({
    label: '命中能力', share: '60.0%', value: '30', deltaDown: false, ratio: 0.6,
    losses: [{ label: '澄清未完成', count: 2, filter: { stage: 'clarifying' } }, { label: '低分', count: 5, filter: { stage: 'low_score' } }, { label: '上下文丢失', count: 1, filter: { stage: 'context_loss' } }],
  })
  expect(delivered).toEqual({ label: '有效交付', share: '44.0%', value: '22', deltaDown: false, ratio: 0.44, losses: [{ label: '高质量', count: 15, filter: { stage: 'delivered', quality: 'high' } }] })
})

function funnelLossFilter(label: string) {
  return studioInsightFunnelSteps(studioInsightAlignmentFixture()).flatMap(step => step.losses).find(loss => loss.label === label)?.filter
}

test('the funnel\'s 未受理 opens the turns that stopped at being turned away', () => {
  expect(funnelLossFilter('未受理')).toEqual({ stage: 'rejected' })
})

test('the funnel\'s 运行报错 opens the turns that stopped at a failed run', () => {
  expect(funnelLossFilter('运行报错')).toEqual({ stage: 'run_error' })
})

test('the funnel\'s 新需求 opens the turns that stopped at asking for something new', () => {
  expect(funnelLossFilter('新需求')).toEqual({ stage: 'new_demand' })
})

test('the funnel\'s 没有对应能力 opens the turns that matched no capability', () => {
  expect(funnelLossFilter('没有对应能力')).toEqual({ stage: 'unmatched' })
})

test('the funnel\'s 澄清未完成 opens the turns that stopped at an open clarification', () => {
  expect(funnelLossFilter('澄清未完成')).toEqual({ stage: 'clarifying' })
})

test('the funnel\'s 低分 opens the turns that stopped at a low score', () => {
  expect(funnelLossFilter('低分')).toEqual({ stage: 'low_score' })
})

test('the funnel\'s 上下文丢失 opens the turns that stopped at lost context', () => {
  expect(funnelLossFilter('上下文丢失')).toEqual({ stage: 'context_loss' })
})

test('the funnel\'s 高质量 opens the delivered turns with a high score', () => {
  expect(funnelLossFilter('高质量')).toEqual({ stage: 'delivered', quality: 'high' })
})

test('the funnel\'s 未评分 opens nothing: 对话明细 lists judged turns only', () => {
  const unscored = studioInsightFunnelSteps(studioInsightAlignmentFixture()).flatMap(step => step.losses).find(loss => loss.label === '未评分')

  expect(unscored).toEqual({ label: '未评分', count: 10 })
})

test('the funnel marks a fall of the mean and of the requests', () => {
  const alignment = studioInsightAlignmentFixture()
  const [mean, requests] = studioInsightFunnelSteps({ ...alignment, previousPeriod: { fromDay: '2026-12-07', toDay: '2026-12-13', evaluatedTurns: 90, mean: 4.4, capabilityCounts: {}, totalTurns: 100 } })

  expect(mean).toMatchObject({ delta: '较前 7 天 −0.5', deltaDown: true })
  expect(requests).toMatchObject({ delta: '较前 7 天 −50%', deltaDown: true })
})

test('the funnel shows no change when there is no span to compare with', () => {
  const steps = studioInsightFunnelSteps(studioInsightAlignmentFixture({ previousPeriod: null }))

  expect(steps.map(step => step.delta)).toEqual([undefined, undefined, undefined, undefined, undefined])
})

test('the funnel writes the requests as a dash, with no change and an empty bar, when the turn metrics could not be read', () => {
  const alignment = studioInsightAlignmentFixture()
  const [, requests, accepted] = studioInsightFunnelSteps({ ...alignment, totalRequests: null, funnel: { ...alignment.funnel, totalTurns: 40, unevaluatedTurns: 0 } })

  expect(requests).toEqual({ label: '总请求', value: '—', deltaDown: false, ratio: 0, losses: [{ label: '未受理', count: 4, filter: { stage: 'rejected' } }, { label: '运行报错', count: 2, filter: { stage: 'run_error' } }] })
  expect(accepted).toMatchObject({ share: '85.0%', value: '34' })
})

test('the funnel leaves the optional losses out when they are zero, and writes shares as dashes when the span has no turn', () => {
  const alignment = studioInsightAlignmentFixture({ previousPeriod: null, totalRequests: 0 })
  const empty = Object.fromEntries(Object.keys(alignment.funnel).map(key => [key, 0])) as typeof alignment.funnel
  const [mean, requests, accepted, matched, delivered] = studioInsightFunnelSteps({ ...alignment, totals: { ...alignment.totals, mean: null }, funnel: empty })

  expect(mean).toMatchObject({ value: '—', ratio: 0 })
  expect(requests).toMatchObject({ value: '0', ratio: 0, losses: [{ label: '未受理', count: 0 }] })
  expect(accepted).toMatchObject({ share: '—', ratio: 0, losses: [{ label: '新需求', count: 0 }] })
  expect(matched?.losses.map(loss => loss.label)).toEqual(['澄清未完成', '低分', '上下文丢失'])
  expect(delivered).toMatchObject({ share: '—', value: '0' })
})
