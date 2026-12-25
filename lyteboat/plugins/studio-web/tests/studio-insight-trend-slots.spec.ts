import { expect, test } from 'vitest'
import { STUDIO_FLYWHEEL_TREND_DAYS } from '@lyteboat/contracts/studio-flywheel'
import { studioInsightTrendSlots } from '../src/client/studio-insight-trend-slots.ts'

test('the trend chart has one slot per day of the trend\'s span, oldest first, whatever days the trend answered', () => {
  const slots = studioInsightTrendSlots([
    { day: '2026-12-14', evaluatedCount: 8, score: 4.1, hasReport: false, requestCount: 10 },
    { day: '2026-12-12', evaluatedCount: 3, score: null, hasReport: true, requestCount: 4 },
    { day: '2026-11-20', evaluatedCount: 9, score: 2, hasReport: false, requestCount: 9 },
  ], '2026-12-14')

  expect(slots).toHaveLength(STUDIO_FLYWHEEL_TREND_DAYS)
  expect(slots[0]).toEqual({ day: '2026-12-01', requests: 0, volume: 0, score: null })
  expect(slots.slice(-3)).toEqual([
    { day: '2026-12-12', requests: 4, volume: 4, score: null },
    { day: '2026-12-13', requests: 0, volume: 0, score: null },
    { day: '2026-12-14', requests: 10, volume: 10, score: 4.1 },
  ])
})

test('a day whose requests could not be read keeps them unknown, and its bar stands for the judged turns', () => {
  const slots = studioInsightTrendSlots([{ day: '2026-12-14', evaluatedCount: 8, score: 3.5, hasReport: false, requestCount: null }], '2026-12-14')

  expect(slots.at(-1)).toEqual({ day: '2026-12-14', requests: null, volume: 8, score: 3.5 })
})
