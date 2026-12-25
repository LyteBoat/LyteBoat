/**
 * The days of 总览's trend chart: one slot per day of the span the chart
 * covers, whether or not the trend answered that day.
 * @module @lyteboat/studio-web/client/studio-insight-trend-slots
 */

import type { STUDIO_FLYWHEEL_TREND_DAYS, StudioFlywheelTrends } from '@lyteboat/contracts/studio-flywheel'
import { studioShiftDay } from './studio-days.ts'

/** The contract's constant, spelled again: importing it as a value would bundle the contract's schemas. */
const TREND_DAYS: typeof STUDIO_FLYWHEEL_TREND_DAYS = 14

/** One day of the chart. */
interface StudioInsightTrendSlot {
  day: string
  /** The day's requests; null when the turn metrics could not be read. */
  requests: number | null
  /** What the day's bar stands for: the requests, or the judged turns when the requests are unknown. */
  volume: number
  score: number | null
}

/**
 * @param points - the trend's days, in any order.
 * @param lastDay - the chart's last day.
 * @returns the chart's days, oldest first; a day the trend does not hold has no requests and no score.
 */
export function studioInsightTrendSlots(points: StudioFlywheelTrends['points'], lastDay: string): StudioInsightTrendSlot[] {
  const byDay = new Map(points.map(point => [point.day, point]))
  return Array.from({ length: TREND_DAYS }, (_, index) => {
    const day = studioShiftDay(lastDay, index - TREND_DAYS + 1)
    const point = byDay.get(day)
    if (point === undefined) return { day, requests: 0, volume: 0, score: null }
    return { day, requests: point.requestCount, volume: point.requestCount ?? point.evaluatedCount, score: point.score }
  })
}
