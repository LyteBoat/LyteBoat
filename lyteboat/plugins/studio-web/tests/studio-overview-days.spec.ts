import { expect, test } from 'vitest'
import { studioOverviewDaysIn } from '../src/client/studio-overview-days.ts'

const TODAY = '2026-12-21'

test('the overview covers the days its URL asks for', () => {
  expect(studioOverviewDaysIn(new URLSearchParams('day=2026-12-20'), TODAY)).toEqual({ fromDay: '2026-12-20', toDay: '2026-12-20' })
  expect(studioOverviewDaysIn(new URLSearchParams('from=2025-12-21&day=2026-12-21'), TODAY)).toEqual({ fromDay: '2025-12-21', toDay: '2026-12-21' })
})

test('without days, or with days it cannot show, it covers the last seven', () => {
  const lastSeven = { fromDay: '2026-12-15', toDay: '2026-12-21' }

  expect(studioOverviewDaysIn(new URLSearchParams(), TODAY)).toEqual(lastSeven)
  expect(studioOverviewDaysIn(new URLSearchParams('day=2026-12-22'), TODAY)).toEqual(lastSeven)
})

test('of a range over 366 days it covers the last 366', () => {
  expect(studioOverviewDaysIn(new URLSearchParams('from=2024-01-01&day=2026-12-20'), TODAY)).toEqual({ fromDay: '2025-12-20', toDay: '2026-12-20' })
})
