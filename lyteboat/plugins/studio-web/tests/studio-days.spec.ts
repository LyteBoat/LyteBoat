import { describe, expect, test } from 'vitest'
import { studioDayRangeIn, studioDayRangeText, studioMonthCells, studioRecentDays, studioShiftDay, studioShiftMonth, studioSpanDays, studioToday, studioWithDayRange } from '../src/client/studio-days.ts'

describe('today', () => {
  test('is the day of the Studio\'s time zone, not of UTC', () => {
    const lateEveningUtc = new Date('2026-12-20T16:30:00Z')

    expect(studioToday(lateEveningUtc, 'Asia/Shanghai')).toBe('2026-12-21')
    expect(studioToday(lateEveningUtc, 'America/New_York')).toBe('2026-12-20')
  })
})

describe('day arithmetic', () => {
  test('crosses a month, a year, and a leap day', () => {
    expect(studioShiftDay('2026-12-31', 1)).toBe('2027-01-01')
    expect(studioShiftDay('2028-03-01', -1)).toBe('2028-02-29')
  })

  test('recent days end with today and cover the count asked for', () => {
    const range = studioRecentDays('2026-12-03', 7)

    expect(range).toEqual({ fromDay: '2026-11-27', toDay: '2026-12-03' })
    expect(studioSpanDays(range)).toBe(7)
  })

  test('a range over a daylight-saving change counts whole days', () => {
    expect(studioSpanDays({ fromDay: '2026-03-07', toDay: '2026-03-09' })).toBe(3)
  })

  test('a single day is written in full, a longer range without its year', () => {
    expect(studioDayRangeText({ fromDay: '2026-12-20', toDay: '2026-12-20' })).toBe('2026-12-20')
    expect(studioDayRangeText({ fromDay: '2026-12-15', toDay: '2026-12-21' })).toBe('12-15 – 12-21')
    // A whole year ends on the day it began, so it names its years.
    expect(studioDayRangeText({ fromDay: '2025-12-10', toDay: '2026-12-10' })).toBe('2025-12-10 – 2026-12-10')
  })
})

describe('the calendar', () => {
  test('a month\'s cells start on Monday', () => {
    const cells = studioMonthCells('2026-12')

    expect(cells.slice(0, 3)).toEqual([null, '2026-12-01', '2026-12-02'])
    expect(cells.filter(cell => cell !== null)).toHaveLength(31)
  })

  test('the month before January is December of the year before', () => {
    expect(studioShiftMonth('2027-01', -1)).toBe('2026-12')
  })
})

describe('days in a URL', () => {
  const today = '2026-12-21'

  test('a range written to a URL is read back, and the other parameters stay', () => {
    const range = { fromDay: '2026-12-15', toDay: '2026-12-21' }

    const params = studioWithDayRange(new URLSearchParams('q=x&day=2026-01-01'), range)

    expect(params.get('q')).toBe('x')
    expect(studioDayRangeIn(params, today)).toEqual(range)
  })

  test('a single day leaves `from` out', () => {
    const params = studioWithDayRange(new URLSearchParams('from=2026-12-01'), { fromDay: today, toDay: today })

    expect(params.toString()).toBe('day=2026-12-21')
    expect(studioDayRangeIn(params, today)).toEqual({ fromDay: today, toDay: today })
  })

  test.each([
    ['no day', ''],
    ['a malformed day', 'day=2026-2-3'],
    ['a day the calendar does not have', 'day=2026-02-30'],
    ['a reversed range', 'from=2026-12-20&day=2026-12-10'],
    ['a day after today', 'day=2026-12-22'],
  ])('%s asks for nothing', (_, search) => {
    expect(studioDayRangeIn(new URLSearchParams(search), today)).toBeNull()
  })
})
