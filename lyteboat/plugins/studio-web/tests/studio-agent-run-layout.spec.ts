import { describe, expect, test } from 'vitest'
import type { StudioAgentRunBucket } from '@lyteboat/contracts/studio'
import { placeStudioRunSections, STUDIO_RUN_RIVER_LEVEL, studioRunClock, studioRunColumns, studioRunLineSegments, studioRunRiver, studioRunSeconds } from '../src/client/studio-agent-run-layout.ts'

const HOUR_MS = 3_600_000
const shanghai = studioRunClock('Asia/Shanghai')

function bucketsFrom(start: string, turnCounts: readonly number[], stepMs = 24 * HOUR_MS): StudioAgentRunBucket[] {
  return turnCounts.map((turnCount, index) => {
    const startedAt = Date.parse(start) + index * stepMs
    return { startedAt, endedAt: startedAt + stepMs, turnCount, erroredCount: 0, unfinishedCount: 0, interceptedCount: 0, durationP95Ms: null, firstContentP95Ms: null, sessionCount: 0, erroredSessionCount: 0 }
  })
}

describe('the clock', () => {
  test('reads a moment in the zone it was made for', () => {
    const moment = Date.parse('2026-12-20T16:05:00Z')

    expect(shanghai(moment)).toEqual({ day: '12-21', time: '00:05', weekday: '周一' })
    expect(studioRunClock('America/New_York')(moment)).toEqual({ day: '12-20', time: '11:05', weekday: '周日' })
  })
})

describe('the columns', () => {
  test('of a week are numbered, name their weekday, and end at today', () => {
    const buckets = bucketsFrom('2026-12-14T00:00:00+08:00', [1, 2, 3, 4, 5, 6, 7])

    const layout = studioRunColumns({ bucketUnit: 'day', buckets }, 1200, Date.parse('2026-12-18T09:00:00+08:00'), shanghai)

    expect(layout.numbered).toBe(true)
    expect(layout.columns.map(column => column.label)).toEqual(['12-14 周一', '12-15 周二', '12-16 周三', '12-17 周四', '12-18 周五', '12-19 周六', '12-20 周日'])
    expect(layout.latest).toEqual({ index: 4, x: layout.columns[4]?.x, center: layout.columns[4]?.center })
  })

  test('leave the weekday out when they are too narrow for it', () => {
    const buckets = bucketsFrom('2026-12-14T00:00:00+08:00', [1, 2, 3, 4, 5, 6, 7])

    const layout = studioRunColumns({ bucketUnit: 'day', buckets }, 820, Date.parse('2026-12-21T09:00:00+08:00'), shanghai)

    expect(layout.columns[0]?.label).toBe('12-14')
    expect(layout.latest.index).toBe(6)
  })

  test('of two weeks draw shapes and label every fifth day, counted back from the last', () => {
    const buckets = bucketsFrom('2026-12-01T00:00:00+08:00', Array.from({ length: 14 }, () => 1))

    const layout = studioRunColumns({ bucketUnit: 'day', buckets }, 1200, Date.parse('2026-12-20T00:00:00+08:00'), shanghai)

    expect(layout.numbered).toBe(false)
    expect(layout.columns.filter(column => column.label !== '').map(column => column.name)).toEqual(['12-04', '12-09', '12-14'])
  })

  test('of the day a clock moves forward are one per hour that existed', () => {
    const buckets = bucketsFrom('2026-03-08T00:00:00-05:00', Array.from({ length: 23 }, () => 0), HOUR_MS)

    const layout = studioRunColumns({ bucketUnit: 'hour', buckets }, 1200, Date.parse('2026-03-09T12:00:00Z'), studioRunClock('America/New_York'))

    expect(layout.columns.slice(0, 4).map(column => column.name)).toEqual(['00:00', '01:00', '03:00', '04:00'])
    expect(layout.columns.at(-1)?.name).toBe('23:00')
  })
})

describe('the river', () => {
  test('is as wide as each day\'s turns and stops at today', () => {
    const buckets = bucketsFrom('2026-12-14T00:00:00+08:00', [10, 20, 0, 0])
    const layout = studioRunColumns({ bucketUnit: 'day', buckets }, 1200, Date.parse('2026-12-16T09:00:00+08:00'), shanghai)

    const river = studioRunRiver(layout, buckets)

    expect(river.stretches.map(stretch => stretch.half)).toEqual([15, 30, 2])
    expect(river.boat.x).toBeGreaterThan(layout.latest.center)
  })

  test('is a thin line when nobody talked', () => {
    const buckets = bucketsFrom('2026-12-14T00:00:00+08:00', [0])
    const layout = studioRunColumns({ bucketUnit: 'day', buckets }, 1200, Date.parse('2026-12-14T09:00:00+08:00'), shanghai)

    const river = studioRunRiver(layout, buckets)

    expect(river.stretches).toEqual([expect.objectContaining({ y: STUDIO_RUN_RIVER_LEVEL + 4, half: 2.5 })])
    expect(river.surface).not.toContain('NaN')
  })
})

test('a line breaks at the days without a figure', () => {
  expect(studioRunLineSegments([null, [1, 1], [2, 2], null, null, [5, 5]])).toEqual([[[1, 1], [2, 2]], [[5, 5]]])
  expect(studioRunLineSegments([null, null])).toEqual([])
})

test('sections stack with a gap, each row under its section\'s head', () => {
  const { placed, height } = placeStudioRunSections([{ rows: [{ height: 32 }, { height: 56 }] }, { rows: [{ height: 32 }] }])

  expect(placed.map(({ y, rows }) => ({ y, rows: rows.map(row => row.y) }))).toEqual([{ y: 0, rows: [39, 71] }, { y: 135, rows: [174] }])
  expect(height).toBe(206)
})

test('seconds keep one decimal, and none is a dash', () => {
  expect([4_249, 0, null].map(studioRunSeconds)).toEqual(['4.2 秒', '0.0 秒', '—'])
})
