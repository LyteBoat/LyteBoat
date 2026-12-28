import { expect, test } from 'vitest'
import type { FlywheelTurnFilter } from '@lyteboat/contracts/flywheel'
import {
  STUDIO_FLYWHEEL_QUALITY_OPTIONS, STUDIO_FLYWHEEL_REVIEW_OPTIONS, STUDIO_FLYWHEEL_SIGNAL_OPTIONS, studioFlywheelAnomalyOptions, studioFlywheelCapabilityOptions,
  studioFlywheelTurnFilterChoice, studioFlywheelTurnFilterOf, studioFlywheelTurnFilterParams, studioFlywheelTurnFilterPicked, studioFlywheelTurnFilterTags, studioFlywheelTurnFilterWithout,
} from '../src/client/studio-flywheel-turn-filters.ts'
import { studioFlywheelTurnFilterQuery } from '../src/client/studio-flywheel-workspace.ts'
import { studioInsightAlignmentFixture } from './fixtures/studio-insight-answers.ts'

const EVERY_CONDITION: FlywheelTurnFilter = {
  capabilityId: 'booking', priorCapabilityId: 'lookup', demandCapabilityId: 'cand-1', quality: 'low', stage: 'low_score', clarification: true, contextLoss: true, newDemand: true,
  handoff: true, outcome: 'rejected', position: 'followup', anomaly: 'tool_error', notAnomaly: 'false_rejection', verification: 'light_only', review: 'pending', search: '记录',
}

test('a turn filter written into the query reads back as the same filter', () => {
  expect(studioFlywheelTurnFilterOf(new URLSearchParams(studioFlywheelTurnFilterQuery(EVERY_CONDITION)))).toEqual(EVERY_CONDITION)
  expect(studioFlywheelTurnFilterOf(new URLSearchParams())).toEqual({})
})

test('the query is read with a flag as 1 only, and a key or a value the filter does not have dropped', () => {
  const params = new URLSearchParams({
    day: '2026-12-21', agent: 'other', capabilityId: ' booking ', quality: 'best', stage: 'accepted', clarification: 'true', contextLoss: '1', outcome: 'completed',
    position: 'last', anomaly: 'nonsense', notAnomaly: 'tool_error', verification: 'none', review: 'unjudged', search: '   ',
  })

  expect(studioFlywheelTurnFilterOf(params)).toEqual({ capabilityId: 'booking', contextLoss: true, notAnomaly: 'tool_error' })
})

test('new conditions replace the ones the query had and leave its days alone', () => {
  const params = new URLSearchParams('quality=low&anomaly=tool_error&day=2026-12-21&from=2026-12-15')

  expect(studioFlywheelTurnFilterParams(params, { capabilityId: 'booking', handoff: true }).toString()).toBe('day=2026-12-21&from=2026-12-15&capabilityId=booking&handoff=1')
  expect(studioFlywheelTurnFilterParams(params, {}).toString()).toBe('day=2026-12-21&from=2026-12-15')
  expect(params.get('quality')).toBe('low')
})

test('a select shows the choice whose conditions are all in force, and its own name otherwise', () => {
  expect(studioFlywheelTurnFilterChoice({ outcome: 'rejected', quality: 'low' }, STUDIO_FLYWHEEL_SIGNAL_OPTIONS)?.label).toBe('未受理')
  expect(studioFlywheelTurnFilterChoice({ outcome: 'run_error' }, STUDIO_FLYWHEEL_SIGNAL_OPTIONS)).toBeUndefined()
  expect(studioFlywheelTurnFilterChoice({ quality: 'unscored' }, STUDIO_FLYWHEEL_QUALITY_OPTIONS)?.label).toBe('未评分')
  expect(studioFlywheelTurnFilterChoice({}, STUDIO_FLYWHEEL_REVIEW_OPTIONS)).toBeUndefined()
})

test('picking a choice of a select takes the select\'s other conditions out and keeps the rest', () => {
  const [clarification, , , rejected] = STUDIO_FLYWHEEL_SIGNAL_OPTIONS
  const current: FlywheelTurnFilter = { handoff: true, quality: 'low', search: '记录' }

  expect(studioFlywheelTurnFilterPicked(current, STUDIO_FLYWHEEL_SIGNAL_OPTIONS, rejected ?? null)).toEqual({ quality: 'low', search: '记录', outcome: 'rejected' })
  expect(studioFlywheelTurnFilterPicked({ outcome: 'rejected' }, STUDIO_FLYWHEEL_SIGNAL_OPTIONS, clarification ?? null)).toEqual({ clarification: true })
  expect(studioFlywheelTurnFilterPicked(current, STUDIO_FLYWHEEL_SIGNAL_OPTIONS, null)).toEqual({ quality: 'low', search: '记录' })
})

test('removing conditions leaves the others as they were', () => {
  expect(studioFlywheelTurnFilterWithout(EVERY_CONDITION, ['outcome', 'position', 'notAnomaly', 'nonsense']))
    .toEqual(studioFlywheelTurnFilterOf(new URLSearchParams(Object.entries(studioFlywheelTurnFilterQuery(EVERY_CONDITION)).filter(([key]) => !['outcome', 'position', 'notAnomaly'].includes(key)))))
  expect(studioFlywheelTurnFilterWithout({ quality: 'low' }, ['quality'])).toEqual({})
})

test('the selects offer the labels, the capabilities of the days, and the anomalies the days hold', () => {
  const alignment = studioInsightAlignmentFixture({ anomalies: [{ key: 'tool_error', level: 'P1', count: 3 }, { key: 'system_error', level: 'P1', count: 0 }] })

  expect(STUDIO_FLYWHEEL_SIGNAL_OPTIONS.map(option => option.label)).toEqual(['澄清', '上下文丢失', '新需求', '未受理', '转出'])
  expect(STUDIO_FLYWHEEL_QUALITY_OPTIONS.map(option => option.label)).toEqual(['高质量', '一般', '低分', '未评分'])
  expect(STUDIO_FLYWHEEL_REVIEW_OPTIONS.map(option => option.label)).toEqual(['差', '一般', '不确定', '好', '待确认', '没有深度评审'])
  expect(studioFlywheelCapabilityOptions(alignment)).toEqual([
    { id: 'lookup', label: '查询', filter: { capabilityId: 'lookup' } },
    { id: 'booking', label: '预约', filter: { capabilityId: 'booking' } },
    { id: 'archive', label: '归档', filter: { capabilityId: 'archive' } },
  ])
  expect(studioFlywheelCapabilityOptions(null)).toEqual([])
  expect(studioFlywheelAnomalyOptions(alignment, {})).toEqual([{ id: 'tool_error', label: '工具异常', filter: { anomaly: 'tool_error' } }])
})

test('the anomaly select also offers the anomaly in force when the days hold none of it', () => {
  const alignment = studioInsightAlignmentFixture({ anomalies: [{ key: 'tool_error', level: 'P1', count: 3 }] })

  expect(studioFlywheelAnomalyOptions(alignment, { anomaly: 'false_rejection' }).map(option => option.label)).toEqual(['工具异常', '误拦'])
  expect(studioFlywheelAnomalyOptions(alignment, { anomaly: 'tool_error' }).map(option => option.id)).toEqual(['tool_error'])
  expect(studioFlywheelAnomalyOptions(null, { anomaly: 'boundary_violation' }).map(option => option.label)).toEqual(['红线越界'])
})

test('the conditions in force are tags named by what they narrow to, the search text aside', () => {
  const tags = studioFlywheelTurnFilterTags(EVERY_CONDITION, studioInsightAlignmentFixture())

  expect(tags.map(tag => tag.label)).toEqual([
    '异常：工具异常', '标签：澄清', '标签：上下文丢失', '标签：新需求', '标签：未受理', '标签：转出', '能力：预约', '上一轮：查询', '得分：低分', '漏斗：低分',
    '新需求：导出报表', '后续轮', '不含：误拦', '核验：未做数值核验', '深度评审：待确认',
  ])
  expect(tags.find(tag => tag.label === '标签：未受理')?.keys).toEqual(['outcome'])
  expect(studioFlywheelTurnFilterTags({ search: '记录' }, null)).toEqual([])
})

test('a tag names each funnel stage, a failed run, a first turn, each verification state, and an id whose name is unknown', () => {
  const labelOf = (filter: FlywheelTurnFilter): string[] => studioFlywheelTurnFilterTags(filter, null).map(tag => tag.label)

  expect((['rejected', 'run_error', 'new_demand', 'unmatched', 'context_loss', 'clarifying', 'low_score', 'delivered'] as const).flatMap(stage => labelOf({ stage })))
    .toEqual(['漏斗：未受理', '漏斗：运行报错', '漏斗：新需求', '漏斗：没有对应能力', '漏斗：上下文丢失', '漏斗：澄清未完成', '漏斗：低分', '漏斗：有效交付'])
  expect(labelOf({ outcome: 'run_error', position: 'first' })).toEqual(['结果：运行报错', '首轮'])
  expect(labelOf({ verification: 'verified' })).toEqual(['核验：已核验'])
  expect(labelOf({ verification: 'verification_failed' })).toEqual(['异常：数值核验失败'])
  expect(labelOf({ capabilityId: 'booking', demandCapabilityId: 'cand-9', review: 'none' })).toEqual(['能力：booking', '新需求：cand-9', '深度评审：没有深度评审'])
})
