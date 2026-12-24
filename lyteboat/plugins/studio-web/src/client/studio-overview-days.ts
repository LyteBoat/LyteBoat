/**
 * The days the overview covers.
 * @module @lyteboat/studio-web/client/studio-overview-days
 */

import type { STUDIO_FLEET_OVERVIEW_MAX_DAYS } from '@lyteboat/contracts/studio'
import { studioDayRangeIn, studioRecentDays, studioSpanDays, type StudioDayRange } from './studio-days.ts'

/** Shown when the URL names no days. */
const DEFAULT_DAYS = 7
/** `GET dashboard/overview` refuses a longer range; written out, so the page's bundle leaves the contracts' schemas out. */
const MAX_DAYS: typeof STUDIO_FLEET_OVERVIEW_MAX_DAYS = 366

/** The days the URL asks for, else the last 7; of a range over 366 days, the last 366. */
export function studioOverviewDaysIn(params: URLSearchParams, today: string): StudioDayRange {
  const asked = studioDayRangeIn(params, today) ?? studioRecentDays(today, DEFAULT_DAYS)
  return studioSpanDays(asked) > MAX_DAYS ? studioRecentDays(asked.toDay, MAX_DAYS) : asked
}
