import { expect, test } from 'vitest'
import { FLYWHEEL_GOOD_MIN_SCORE, FLYWHEEL_SESSION_ENDINGS } from '@lyteboat/contracts/flywheel'
import { STUDIO_INSIGHT_HIGH_ENDING_FROM, studioInsightEntryRows, studioInsightExitRows } from '../src/client/studio-insight-session-rows.ts'

test('首轮能力 lists a built capability under its name, and the starts that are no capability under the page\'s names, in the order given', () => {
  expect(studioInsightEntryRows([
    { kind: 'capability', capabilityId: 'skill-orders', name: '订单查询', count: 5, share: 0.5 },
    { kind: 'rejected', count: 2, share: 0.2 },
    { kind: 'new_demand', count: 2, share: 0.2 },
    { kind: 'other', count: 1, share: 0.1 },
  ])).toEqual([
    { key: 'capability:skill-orders', label: '订单查询', count: 5, share: 0.5 },
    { key: 'rejected', label: '首轮未受理', count: 2, share: 0.2 },
    { key: 'new_demand', label: '新需求', count: 2, share: 0.2 },
    { key: 'other', label: '开放澄清、其它', count: 1, share: 0.1 },
  ])
})

test('首轮能力 keeps a capability apart from a start that is no capability when the capability\'s id is one of their kinds', () => {
  const rows = studioInsightEntryRows([{ kind: 'capability', capabilityId: 'other', name: 'Other', count: 1, share: 0.5 }, { kind: 'other', count: 1, share: 0.5 }])

  expect(rows.map(row => row.key)).toEqual(['capability:other', 'other'])
})

test('结束方式 names every ending, the three by score with the lines they are cut at', () => {
  const rows = studioInsightExitRows(FLYWHEEL_SESSION_ENDINGS.map((ending, index) => ({ ending, count: index + 1, share: 0.1 })))

  expect(rows.map(row => row.label)).toEqual([
    '首轮未受理后离开', '超范围结束', '误拦中断', '红线越界异常结束', '系统异常结束', '澄清未回复流失', '未评分',
    '高质量结束（≥ 4.0 分）', '正常完成（3.0–3.9 分）', '低分结束（< 3.0 分）',
  ])
  expect(rows[0]).toEqual({ key: 'first_turn_rejected', label: '首轮未受理后离开', count: 1, share: 0.1 })
  expect(STUDIO_INSIGHT_HIGH_ENDING_FROM).toBe(FLYWHEEL_GOOD_MIN_SCORE)
})

test('a span without sessions has no rows', () => {
  expect(studioInsightEntryRows([])).toEqual([])
  expect(studioInsightExitRows([])).toEqual([])
})
