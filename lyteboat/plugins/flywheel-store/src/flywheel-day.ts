/**
 * The calendar the flywheel cuts time by: the day of a moment in a time zone,
 * the moments a span of days covers there, and the minute a token budget
 * counts in.
 * @module @lyteboat/flywheel-store/flywheel-day
 */

const dayFormats = new Map<string, Intl.DateTimeFormat>()

/**
 * @param timeZone - an IANA time zone.
 * @returns the formatter of that zone's days.
 * @throws when the runtime knows no such time zone.
 */
function dayFormatOf(timeZone: string): Intl.DateTimeFormat {
  let format = dayFormats.get(timeZone)
  if (format === undefined) {
    try {
      // en-CA writes a date as YYYY-MM-DD.
      format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    } catch (error) {
      throw new Error(`lyteboat flywheel store: "${timeZone}" is not an IANA time zone`, { cause: error })
    }
    dayFormats.set(timeZone, format)
  }
  return format
}

/**
 * @param at - a moment (epoch ms).
 * @param timeZone - an IANA time zone.
 * @returns the moment's day there, `YYYY-MM-DD`.
 * @throws when the runtime knows no such time zone.
 */
export function flywheelDayOf(at: number, timeZone: string): string {
  return dayFormatOf(timeZone).format(at)
}

/** No time zone is further from UTC than this. */
const MAX_ZONE_OFFSET_MS = 14 * 3_600_000
const DAY_MS = 86_400_000

/** The first moment of a day in a time zone, whatever the zone's offset is on it; the day is named by the UTC midnight that bears its name. */
function firstMomentOfDay(utcMidnight: number, timeZone: string): number {
  const day = new Date(utcMidnight).toISOString().slice(0, 10)
  // The day of a moment never goes back as time goes on, so the first moment that is on the day or later is found by halving.
  let before = utcMidnight - MAX_ZONE_OFFSET_MS - 1
  let onOrAfter = utcMidnight + MAX_ZONE_OFFSET_MS
  while (onOrAfter - before > 1) {
    const middle = before + Math.floor((onOrAfter - before) / 2)
    if (flywheelDayOf(middle, timeZone) < day) before = middle
    else onOrAfter = middle
  }
  return onOrAfter
}

/**
 * @param fromDay - a span's first day, `YYYY-MM-DD`.
 * @param toDay - its last day, included.
 * @param timeZone - an IANA time zone.
 * @returns the moments (epoch ms) the span covers there: from its first day's first moment up to, not including, the first moment of the day after its last.
 * @throws when the runtime knows no such time zone.
 */
export function flywheelDaysWindowOf(fromDay: string, toDay: string, timeZone: string): { since: number; until: number } {
  return {
    since: firstMomentOfDay(Date.parse(`${fromDay}T00:00:00Z`), timeZone),
    until: firstMomentOfDay(Date.parse(`${toDay}T00:00:00Z`) + DAY_MS, timeZone),
  }
}

/**
 * @param at - a moment (epoch ms).
 * @returns the minute it falls in, counted from the epoch.
 */
export function flywheelMinuteOf(at: number): number {
  return Math.floor(at / 60_000)
}
