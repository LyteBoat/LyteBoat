/**
 * The Studio's days: a day is a `YYYY-MM-DD` string, a calendar day of the
 * time zone the server counts in (`GET config/time-zone`). Only
 * {@link studioToday} needs that zone; the arithmetic on days runs in UTC, so
 * the browser's own zone never shifts one.
 * @module @lyteboat/studio-web/client/studio-days
 */

const DAY_MS = 86_400_000

/** A run of days, both ends included. */
export interface StudioDayRange {
  fromDay: string
  toDay: string
}

function studioDayStart(day: string): number {
  return Date.parse(`${day}T00:00:00Z`)
}

function studioDayOf(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10)
}

/**
 * @param now - the moment.
 * @param timeZone - the IANA zone the Studio counts its days in.
 * @returns the day it is there.
 */
export function studioToday(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** The day `delta` days after `day`, before it when negative. */
export function studioShiftDay(day: string, delta: number): string {
  return studioDayOf(studioDayStart(day) + delta * DAY_MS)
}

/** The `count` days that end with `today`. */
export function studioRecentDays(today: string, count: number): StudioDayRange {
  return { fromDay: studioShiftDay(today, 1 - count), toDay: today }
}

/** How many days a range covers, both ends counted. */
export function studioSpanDays({ fromDay, toDay }: StudioDayRange): number {
  return Math.round((studioDayStart(toDay) - studioDayStart(fromDay)) / DAY_MS) + 1
}

/** How a range is written: `2026-12-20`, or `12-15 – 12-21`; with the years once it reaches the same day of another one. */
export function studioDayRangeText({ fromDay, toDay }: StudioDayRange): string {
  if (studioSpanDays({ fromDay, toDay }) > 365) return `${fromDay} – ${toDay}`
  return fromDay === toDay ? toDay : `${fromDay.slice(5)} – ${toDay.slice(5)}`
}

/** The month (`YYYY-MM`) `delta` months after `month`. */
export function studioShiftMonth(month: string, delta: number): string {
  const first = new Date(studioDayStart(`${month}-01`))
  first.setUTCMonth(first.getUTCMonth() + delta)
  return first.toISOString().slice(0, 7)
}

/** A month's calendar cells, weeks starting on Monday: nulls before the first, then its days. */
export function studioMonthCells(month: string): (string | null)[] {
  const first = studioDayStart(`${month}-01`)
  const lead = (new Date(first).getUTCDay() + 6) % 7
  const days = Math.round((studioDayStart(`${studioShiftMonth(month, 1)}-01`) - first) / DAY_MS)
  return [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, index) => studioDayOf(first + index * DAY_MS)),
  ]
}

function isStudioDay(text: string): boolean {
  const start = /^\d{4}-\d{2}-\d{2}$/u.test(text) ? studioDayStart(text) : Number.NaN
  // Some engines roll 30 February over into March instead of refusing it.
  return !Number.isNaN(start) && studioDayOf(start) === text
}

/**
 * The days a URL asks for: `day` is the last one and `from` the first, absent for a single day.
 * @returns null when they are missing, malformed, reversed, or after `today`.
 */
export function studioDayRangeIn(params: URLSearchParams, today: string): StudioDayRange | null {
  const toDay = params.get('day') ?? ''
  const fromDay = params.get('from') ?? toDay
  return isStudioDay(fromDay) && isStudioDay(toDay) && fromDay <= toDay && toDay <= today ? { fromDay, toDay } : null
}

/** A copy of `params` that asks for `range`; the other parameters stay. */
export function studioWithDayRange(params: URLSearchParams, { fromDay, toDay }: StudioDayRange): URLSearchParams {
  const next = new URLSearchParams(params)
  next.set('day', toDay)
  if (fromDay === toDay) next.delete('from')
  else next.set('from', fromDay)
  return next
}
