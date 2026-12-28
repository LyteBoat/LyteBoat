/**
 * The Studio's calendar: which texts are days, and when a day starts and how
 * long it lasts in a time zone, the days the clocks change included.
 */
import { describe, expect, it } from 'vitest'
import { StudioCalendar, isStudioDay, studioDayAfter, studioDayCount, studioDayNames, studioHoursOf } from '../src/studio-calendar.ts'

const HOUR = 3_600_000
const iso = (time: number): string => new Date(time).toISOString()

describe('isStudioDay', () => {
  it.each(['2026-09-20', '2024-02-29'])('takes %s', (day) => {
    expect(isStudioDay(day)).toBe(true)
  })

  it.each(['', '2026-02-29', '2026-02-30', '2026-13-01', '2026-00-10', '2026-9-20', '2026-09-20T00:00', '20260920'])('refuses %j', (day) => {
    expect(isStudioDay(day)).toBe(false)
  })
})

describe('studioDayAfter and studioDayNames', () => {
  it('count days across a month\'s and a leap day\'s end, forwards and backwards', () => {
    expect(studioDayAfter('2024-02-28', 2)).toBe('2024-03-01')
    expect(studioDayAfter('2026-03-01', -1)).toBe('2026-02-28')
    expect(studioDayAfter('2026-03-10', 0)).toBe('2026-03-10')
  })

  it('name each day of a range oldest first, and none of a range that runs backwards', () => {
    expect(studioDayNames('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
    expect(studioDayNames('2026-03-10', '2026-03-10')).toEqual(['2026-03-10'])
    expect(studioDayNames('2026-03-10', '2026-03-09')).toEqual([])
  })
})

describe('StudioCalendar', () => {
  it('names the day a time falls on in its zone, up to the last instant before the zone\'s midnight', () => {
    const shanghai = new StudioCalendar('Asia/Shanghai')
    const midnight = Date.UTC(2026, 8, 19, 16)

    expect([shanghai.dayAt(midnight - 1), shanghai.dayAt(midnight)]).toEqual(['2026-09-19', '2026-09-20'])
    expect(new StudioCalendar('America/New_York').dayAt(midnight)).toBe('2026-09-19')
  })

  it('starts a day at the zone\'s midnight and ends a range with the last day', () => {
    const { startedAt, endedAt } = new StudioCalendar('Asia/Shanghai').span('2026-09-20', '2026-09-21')

    expect([iso(startedAt), iso(endedAt)]).toEqual(['2026-09-19T16:00:00.000Z', '2026-09-21T16:00:00.000Z'])
  })

  it.each([
    ['the clocks go forward', '2026-03-08', '2026-03-08T05:00:00.000Z', 23],
    ['the clocks go back', '2026-11-01', '2026-11-01T04:00:00.000Z', 25],
    ['neither happens', '2026-06-01', '2026-06-01T04:00:00.000Z', 24],
  ])('gives a day its hours when %s', (_, day, start, hours) => {
    const span = new StudioCalendar('America/New_York').span(day, day)

    const buckets = studioHoursOf(span)

    expect(iso(span.startedAt)).toBe(start)
    expect(buckets).toHaveLength(hours)
    expect(buckets[0]?.startedAt).toBe(span.startedAt)
    expect(buckets.at(-1)?.endedAt).toBe(span.endedAt)
    expect(buckets.every(bucket => bucket.endedAt - bucket.startedAt === HOUR)).toBe(true)
  })

  it('starts a day whose midnight the clocks skip at its first instant', () => {
    // Santiago goes from 24:00 on the 6th straight to 01:00 on the 7th.
    const { startedAt, endedAt } = new StudioCalendar('America/Santiago').span('2025-09-07', '2025-09-07')

    expect(iso(startedAt)).toBe('2025-09-07T04:00:00.000Z')
    expect(endedAt - startedAt).toBe(23 * HOUR)
  })

  it('shortens the last hour of a day the clocks change by half an hour', () => {
    const hours = studioHoursOf(new StudioCalendar('Australia/Lord_Howe').span('2026-10-04', '2026-10-04'))

    expect(hours).toHaveLength(24)
    expect(hours.map(hour => (hour.endedAt - hour.startedAt) / HOUR).at(-1)).toBe(0.5)
  })

  it('lays the days of a range end to end across a clock change', () => {
    const days = new StudioCalendar('America/New_York').days('2026-03-07', '2026-03-09')

    expect(days.map(day => (day.endedAt - day.startedAt) / HOUR)).toEqual([24, 23, 24])
    expect(days.slice(1).map(day => day.startedAt)).toEqual(days.slice(0, -1).map(day => day.endedAt))
    expect(studioDayCount('2026-03-07', '2026-03-09')).toBe(3)
  })

  it('refuses a time zone that does not exist', () => {
    expect(() => new StudioCalendar('Mars/Olympus')).toThrow('timeZone must be an IANA time zone, not "Mars/Olympus"')
  })
})
