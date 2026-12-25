/**
 * Arithmetic on the flywheel's days, `YYYY-MM-DD` texts: the days of a span,
 * the span of the same length before one, and the span of a month.
 * @module @lyteboat/flywheel-store/insight-day-spans
 */

import type { FlywheelDayRange } from '@lyteboat/contracts/flywheel'

const DAY_MS = 86_400_000

// A day is a calendar date whatever its time zone, so UTC midnights count days without a daylight-saving step.
function epochOfFlywheelDay(day: string): number {
  return Date.parse(`${day}T00:00:00Z`)
}

function flywheelDayAtEpoch(epoch: number): string {
  return new Date(epoch).toISOString().slice(0, 10)
}

/**
 * @param days - a span, both days included.
 * @returns every day of it, oldest first; none when it ends before it starts.
 */
export function flywheelDaysOf(days: FlywheelDayRange): string[] {
  const last = epochOfFlywheelDay(days.toDay)
  const listed: string[] = []
  for (let epoch = epochOfFlywheelDay(days.fromDay); epoch <= last; epoch += DAY_MS) listed.push(flywheelDayAtEpoch(epoch))
  return listed
}

/**
 * @param days - a span, both days included.
 * @returns the span of the same length that ends the day before it starts.
 */
export function previousFlywheelDayRange(days: FlywheelDayRange): FlywheelDayRange {
  const first = epochOfFlywheelDay(days.fromDay)
  const lengthMs = epochOfFlywheelDay(days.toDay) - first
  return { fromDay: flywheelDayAtEpoch(first - DAY_MS - lengthMs), toDay: flywheelDayAtEpoch(first - DAY_MS) }
}

/**
 * @param month - `YYYY-MM`.
 * @returns a span that holds every day of the month and no other; its last day need not exist.
 */
export function flywheelMonthRange(month: string): FlywheelDayRange {
  return { fromDay: `${month}-01`, toDay: `${month}-31` }
}
