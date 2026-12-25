/**
 * The worker's local clock: the day and the time of day of a moment in the
 * worker's time zone, the day before a day, and the instants a day covers
 * there. The daily purge and the daily reports are due by it.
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
export class FlywheelWorkerClock {
  private readonly localClock: Intl.DateTimeFormat

  /**
   * @param timeZone - an IANA time zone.
   * @throws when the time zone is not one the runtime knows.
   */
  constructor(timeZone: string) {
    try {
      this.localClock = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    } catch {
      // Intl rejects only the time zone here; every other option is a literal.
      throw new Error(`lyteboat flywheel worker: timeZone ${JSON.stringify(timeZone)} is not an IANA time zone`)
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
