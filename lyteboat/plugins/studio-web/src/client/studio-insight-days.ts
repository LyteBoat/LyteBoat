/**
 * The 业务洞察 page's days, all in the agent's time zone: the days a URL asks
 * for, the day the page opens on when the URL asks for none, and the days the
 * date control marks as having data.
 * @module @lyteboat/studio-web/client/studio-insight-days
 */

import type { STUDIO_FLYWHEEL_MAX_DAYS, StudioFlywheelAvailability, StudioFlywheelCalendar } from '@lyteboat/contracts/studio-flywheel'
import { studioDayRangeIn, studioRecentDays, studioSpanDays, type StudioDayRange } from './studio-days.ts'

/** The contract's constant, spelled again: importing it as a value would bundle the contract's schemas. */
const MAX_DAYS: typeof STUDIO_FLYWHEEL_MAX_DAYS = 366

/**
 * @param params - the page's query.
 * @param today - the agent's today.
 * @returns the days the query asks for; of a span longer than the flywheel's routes cover, its last days; null when the query names no valid days.
 */
export function studioInsightDaysIn(params: URLSearchParams, today: string): StudioDayRange | null {
  const asked = studioDayRangeIn(params, today)
  return asked !== null && studioSpanDays(asked) > MAX_DAYS ? studioRecentDays(asked.toDay, MAX_DAYS) : asked
}

/** The day the page opens on: the agent's latest day with a judged turn, else its today. */
export function studioInsightOpeningDay({ latestDay, today }: StudioFlywheelAvailability): string {
  return latestDay ?? today
}

/** The days of a month the date control marks: those with a judged turn or a request. */
export function studioInsightMarkedDays({ days }: StudioFlywheelCalendar): string[] {
  return days.filter(day => day.evaluatedTurns > 0 || (day.requestCount ?? 0) > 0).map(day => day.day)
}
