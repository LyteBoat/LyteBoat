import { expect, test } from 'vitest'
import { STUDIO_FLYWHEEL_MAX_DAYS } from '@lyteboat/contracts/studio-flywheel'
import { studioSpanDays } from '../src/client/studio-days.ts'
import { studioInsightDaysIn, studioInsightMarkedDays, studioInsightOpeningDay } from '../src/client/studio-insight-days.ts'

const TODAY = '2026-12-14'

test('the page shows the days its URL asks for when they are valid days up to the agent\'s today', () => {
  expect(studioInsightDaysIn(new URLSearchParams('day=2026-12-10'), TODAY)).toEqual({ fromDay: '2026-12-10', toDay: '2026-12-10' })
  expect(studioInsightDaysIn(new URLSearchParams('from=2026-12-01&day=2026-12-07&x=1'), TODAY)).toEqual({ fromDay: '2026-12-01', toDay: '2026-12-07' })
})

test('the page has no days when its URL names none, a malformed one, a reversed span, or a day after the agent\'s today', () => {
  expect(studioInsightDaysIn(new URLSearchParams(''), TODAY)).toBeNull()
  expect(studioInsightDaysIn(new URLSearchParams('day=yesterday'), TODAY)).toBeNull()
  expect(studioInsightDaysIn(new URLSearchParams('from=2026-12-08&day=2026-12-07'), TODAY)).toBeNull()
  expect(studioInsightDaysIn(new URLSearchParams('day=2026-12-15'), TODAY)).toBeNull()
})

test('the page shows the last days of a span longer than the flywheel\'s routes cover', () => {
  const shown = studioInsightDaysIn(new URLSearchParams('from=2024-01-01&day=2026-12-10'), TODAY)

  expect(shown?.toDay).toBe('2026-12-10')
  expect(shown === null ? 0 : studioSpanDays(shown)).toBe(STUDIO_FLYWHEEL_MAX_DAYS)
  expect(studioInsightDaysIn(new URLSearchParams('from=2025-12-10&day=2026-12-10'), TODAY)).toEqual({ fromDay: '2025-12-10', toDay: '2026-12-10' })
})

test('the page opens on the agent\'s latest day with a judged turn, and on its today when it has none', () => {
  expect(studioInsightOpeningDay({ latestDay: '2026-12-11', today: TODAY })).toBe('2026-12-11')
  expect(studioInsightOpeningDay({ latestDay: null, today: TODAY })).toBe(TODAY)
})

test('the date control marks the days of a month that have a judged turn or a request, and not a day that has only a report', () => {
  const marked = studioInsightMarkedDays({
    month: '2026-12',
    days: [
      { day: '2026-12-01', evaluatedTurns: 3, hasReport: true, requestCount: 5 },
      { day: '2026-12-02', evaluatedTurns: 0, hasReport: false, requestCount: 2 },
      { day: '2026-12-03', evaluatedTurns: 4, hasReport: false, requestCount: null },
      { day: '2026-12-04', evaluatedTurns: 0, hasReport: true, requestCount: 0 },
      { day: '2026-12-05', evaluatedTurns: 0, hasReport: true, requestCount: null },
    ],
  })

  expect(marked).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
})
