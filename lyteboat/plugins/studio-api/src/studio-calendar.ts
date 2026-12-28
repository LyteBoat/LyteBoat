/**
 * The Studio's calendar: which instants a day covers in the configured time
 * zone. A day runs from its first instant there to the next day's, so it
 * lasts 23 or 25 hours when the clocks change, and its hours are counted in
 * elapsed time: the hour the clocks skip has no bucket, the one they repeat
 * has two.
 * @module @lyteboat/studio-api/studio-calendar
 */

/** A stretch of time (epoch ms); the end is not included. */
export interface StudioTimeSpan {
  startedAt: number
  endedAt: number
}

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** A day as the UTC midnight that bears its name, so days are counted in whole `DAY_MS`. */
function dayNumberOf(day: string): number {
  return Date.parse(`${day}T00:00:00Z`)
}

/** Whether a text is a day of the calendar, `YYYY-MM-DD`. */
export function isStudioDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return false
  const day = dayNumberOf(text)
  // Date.parse may roll 30 February over into March; the day it means then has another name.
  return !Number.isNaN(day) && new Date(day).toISOString().startsWith(text)
}

/** How many days a range covers, both ends included; below 1 when it runs backwards. */
export function studioDayCount(fromDay: string, toDay: string): number {
  return (dayNumberOf(toDay) - dayNumberOf(fromDay)) / DAY_MS + 1
}

/** The day `count` days after a day; before it when `count` is negative. */
export function studioDayAfter(day: string, count: number): string {
  return new Date(dayNumberOf(day) + count * DAY_MS).toISOString().slice(0, 10)
}

/** The name of each day of a range, both ends included, oldest first. */
export function studioDayNames(fromDay: string, toDay: string): string[] {
  return Array.from({ length: studioDayCount(fromDay, toDay) }, (_, index) => studioDayAfter(fromDay, index))
}

/** The hours of a span; the last is shorter when the span is not whole hours (a clock change of half an hour). */
export function studioHoursOf({ startedAt, endedAt }: StudioTimeSpan): StudioTimeSpan[] {
  return Array.from({ length: Math.ceil((endedAt - startedAt) / HOUR_MS) }, (_, index) => ({
    startedAt: startedAt + index * HOUR_MS,
    endedAt: Math.min(startedAt + (index + 1) * HOUR_MS, endedAt),
  }))
}

/** The days of one time zone. */
export class StudioCalendar {
  private readonly localDay: Intl.DateTimeFormat

  /**
   * @param timeZone - an IANA time zone name.
   * @throws when this runtime knows no such time zone.
   */
  constructor(readonly timeZone: string) {
    try {
      // The en-CA date is written YYYY-MM-DD.
      this.localDay = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    } catch (error: unknown) {
      throw new Error(`studio-api: timeZone must be an IANA time zone, not ${JSON.stringify(timeZone)}`, { cause: error })
    }
  }

  /** The day a time (epoch ms) falls on in this time zone. */
  dayAt(at: number): string {
    return this.localDay.format(at)
  }

  /** The time from the first day's start to the last day's end, both days included. */
  span(fromDay: string, toDay: string): StudioTimeSpan {
    return { startedAt: this.startOf(dayNumberOf(fromDay)), endedAt: this.startOf(dayNumberOf(toDay) + DAY_MS) }
  }

  /** Each day of a range, both ends included. */
  days(fromDay: string, toDay: string): StudioTimeSpan[] {
    const first = dayNumberOf(fromDay)
    const starts = Array.from({ length: studioDayCount(fromDay, toDay) + 1 }, (_, index) => this.startOf(first + index * DAY_MS))
    return starts.slice(1).map((endedAt, index) => ({ startedAt: starts[index] ?? endedAt, endedAt }))
  }

  /**
   * The first instant whose local date is this day or later, by bisection: a
   * search needs no rule for a midnight the clocks skip or repeat, where
   * offset arithmetic does.
   */
  private startOf(day: number): number {
    // Local time is at most 14 hours ahead of UTC and 12 behind it.
    let before = day - 15 * HOUR_MS
    let reached = day + 13 * HOUR_MS
    while (reached - before > 1) {
      const middle = Math.floor((before + reached) / 2)
      if (dayNumberOf(this.dayAt(middle)) >= day) reached = middle
      else before = middle
    }
    return reached
  }
}
