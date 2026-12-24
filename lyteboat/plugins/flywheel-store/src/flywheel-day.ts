/**
 * The calendar the flywheel cuts time by: the day of a moment in a time zone,
 * and the minute a token budget counts in.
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

/**
 * @param at - a moment (epoch ms).
 * @returns the minute it falls in, counted from the epoch.
 */
export function flywheelMinuteOf(at: number): number {
  return Math.floor(at / 60_000)
}
