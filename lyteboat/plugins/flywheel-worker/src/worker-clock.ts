/**
 * The clock the worker reads a time zone by: the day and the time of day of
 * a moment there, the day before a day, and the instants a day covers. The
 * worker configures no time zone of its own. A daily report is due by the
 * clock of its agent's time zone and the daily purge by the clock of the
 * database's, both as the flywheel store records them, so the worker's days
 * are the days the evaluations are filed under.
 * @module @lyteboat/flywheel-worker/worker-clock
 */

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** A day as the UTC midnight that bears its name. */
const dayNumberOf = (day: string): number => Date.parse(`${day}T00:00:00Z`)

/**
 * @param timeOfDay - `HH:MM`, as the worker's config validates it.
 * @returns the minutes from midnight.
 */
export function minutesOfTimeOfDay(timeOfDay: string): number {
  const [hours = 0, minutes = 0] = timeOfDay.split(':').map(Number)
  return hours * 60 + minutes
}

/** The clock of one time zone. */
class FlywheelWorkerClock {
  private readonly localClock: Intl.DateTimeFormat

  constructor(timeZone: string) {
    try {
      this.localClock = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    } catch {
      // Intl rejects only the time zone here; every other option is a literal.
      throw new Error(`lyteboat flywheel worker: the time zone ${JSON.stringify(timeZone)} the flywheel store records is not an IANA time zone`)
    }
  }

  /**
   * @param now - a moment (epoch ms).
   * @returns its local day, `YYYY-MM-DD`, and the minutes since that day's midnight on the local clock.
   */
  at(now: number): { day: string; minutes: number } {
    const parts = new Map(this.localClock.formatToParts(now).map(part => [part.type, part.value]))
    return {
      day: `${parts.get('year') ?? ''}-${parts.get('month') ?? ''}-${parts.get('day') ?? ''}`,
      minutes: Number(parts.get('hour')) * 60 + Number(parts.get('minute')),
    }
  }

  /**
   * @param day - a day, `YYYY-MM-DD`.
   * @returns the day before it.
   */
  dayBefore(day: string): string {
    return new Date(dayNumberOf(day) - DAY_MS).toISOString().slice(0, 10)
  }

  /**
   * @param day - a day, `YYYY-MM-DD`.
   * @returns the day's first instant on the local clock and the next day's (epoch ms); the end is not part of the day.
   */
  spanOf(day: string): { startedAt: number; endedAt: number } {
    return { startedAt: this.startOf(dayNumberOf(day)), endedAt: this.startOf(dayNumberOf(day) + DAY_MS) }
  }

  // By bisection: a search needs no rule for a midnight the clocks skip or repeat, where offset arithmetic does.
  private startOf(dayNumber: number): number {
    // Local time is at most 14 hours ahead of UTC and 12 behind it.
    let before = dayNumber - 15 * HOUR_MS
    let reached = dayNumber + 13 * HOUR_MS
    while (reached - before > 1) {
      const middle = Math.floor((before + reached) / 2)
      if (dayNumberOf(this.at(middle).day) >= dayNumber) reached = middle
      else before = middle
    }
    return reached
  }
}

const clocks = new Map<string, FlywheelWorkerClock>()

/**
 * @param timeZone - an IANA time zone, as the flywheel store records it.
 * @returns the clock of that time zone.
 * @throws when the time zone is not one the runtime knows.
 */
export function flywheelWorkerClockOf(timeZone: string): FlywheelWorkerClock {
  let clock = clocks.get(timeZone)
  if (clock === undefined) {
    clock = new FlywheelWorkerClock(timeZone)
    clocks.set(timeZone, clock)
  }
  return clock
}
