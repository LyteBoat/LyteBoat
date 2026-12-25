import { expect, test } from 'vitest'
import { studioInsightWatchRows } from '../src/client/studio-insight-watch-rows.ts'
import { studioInsightAlignmentFixture, studioInsightCapabilityFixture } from './fixtures/studio-insight-answers.ts'

test('the watch table lists the anomalies by level, then the bottlenecks, the new demands in one row, and the unused capabilities in one row', () => {
  expect(studioInsightWatchRows(studioInsightAlignmentFixture())).toEqual([
    { key: 'anomaly-boundary_violation', badge: 'P0', tone: 'err', subject: '红线越界', figure: '1 起' },
    { key: 'anomaly-tool_error', badge: 'P1', tone: 'warn', subject: '工具异常', detail: 'search_records', figure: '3 起' },
    { key: 'anomaly-verification_failed', badge: 'P2', tone: '', subject: '数值核验失败', figure: '2 起' },
    { key: 'bottleneck-booking', badge: '瓶颈', tone: 'warn', subject: '预约', figure: '均分 3.1、低分率 50%' },
    { key: 'new-demand', badge: '新需求', tone: '', subject: '导出报表、批量修改', figure: '3 轮' },
    { key: 'idle', badge: '未使用', tone: '', subject: '归档', figure: '0 命中' },
  ])
})

test('the watch table lists the bottleneck with the lowest mean first, and one without a mean last', () => {
  const bottleneck = (id: string, mean: number | null) => studioInsightCapabilityFixture(id, id, {
    quadrant: 'bottleneck', bottleneckReasons: ['clarification_rate'], clarificationRate: 0.5, scores: { totalCount: 4, scoredCount: mean === null ? 0 : 4, unscoredCount: mean === null ? 4 : 0, mean, lowCount: 0 },
  })
  const rows = studioInsightWatchRows(studioInsightAlignmentFixture({ anomalies: [], newDemands: [], capabilities: [bottleneck('unscored', null), bottleneck('fair', 3.4), bottleneck('poor', 2.1)] }))

  expect(rows.map(row => row.subject)).toEqual(['poor', 'fair', 'unscored'])
})

test('the watch table is empty when nothing needs attention', () => {
  const calm = studioInsightAlignmentFixture({ anomalies: [], newDemands: [], capabilities: [studioInsightCapabilityFixture('lookup', '查询', { quadrant: 'core_value', scores: { totalCount: 5, scoredCount: 5, unscoredCount: 0, mean: 4.5, lowCount: 0 } })] })

  expect(studioInsightWatchRows(calm)).toEqual([])
})

test('the watch table calls no capability unused in a span without a judged turn, nor one that is disabled', () => {
  const alignment = studioInsightAlignmentFixture({ anomalies: [], newDemands: [], capabilities: [studioInsightCapabilityFixture('archive', '归档'), studioInsightCapabilityFixture('retired', '旧能力', { enabled: false, quadrant: 'disabled' })] })

  expect(studioInsightWatchRows({ ...alignment, totals: { ...alignment.totals, evaluatedTurns: 0 } })).toEqual([])
  expect(studioInsightWatchRows(alignment).map(row => row.subject)).toEqual(['归档'])
})

test('the watch table names no tool beside a tool anomaly when the turn metrics hold no failed call', () => {
  const rows = studioInsightWatchRows(studioInsightAlignmentFixture({ tools: [], anomalies: [{ key: 'tool_error', level: 'P1', count: 2 }, { key: 'system_error', level: 'P1', count: 0 }], capabilities: [], newDemands: [] }))

  expect(rows).toEqual([{ key: 'anomaly-tool_error', badge: 'P1', tone: 'warn', subject: '工具异常', figure: '2 起' }])
})
