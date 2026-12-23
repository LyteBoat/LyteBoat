/**
 * What a list of sessions is filtered by (a time window, only anomalies, only
 * sessions with an errored or an intercepted turn, grouping by user), how the
 * window's inputs are read and written, and how another page's link carries the
 * conditions. The inputs are in the browser's time zone.
 * @module @lyteboat/studio-web/client/studio-session-filter-conditions
 */

import type { StudioSessionTurnStatus } from '@lyteboat/contracts/studio'

const MINUTE_MS = 60_000
const RECENT_WINDOW_MS = 2 * 60 * MINUTE_MS

/** All sessions, the last two hours, or a window typed in. */
export type StudioSessionTimeScope = 'all' | 'recent' | 'custom'

/** The two inputs of a window, `YYYY/MM/DD HH:mm`. */
export interface StudioSessionDateRange {
  since: string
  until: string
}

export interface StudioSessionListFilter {
  timeScope: StudioSessionTimeScope
  /** For `recent`, computed when the filter is applied; unused for `all`. */
  range: StudioSessionDateRange
  anomalyOnly: boolean
  /** A turn did not finish or a tool failed in it, counted as the agent's overview counts `errored`. */
  erroredOnly: boolean
  interceptedOnly: boolean
  groupByUser: boolean
}

/** A moment as a window's input shows it. */
export function studioSessionDateTimeText(epochMs: number): string {
  const date = new Date(epochMs)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(date.getFullYear())}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function studioSessionDateTimeOf(text: string): number | undefined {
  const match = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2})$/u.exec(text.trim())
  if (match === null) return undefined
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0] = match.slice(1).map(Number)
  const epochMs = new Date(year, month - 1, day, hour, minute).getTime()
  // `new Date` rolls 31 February over instead of refusing it.
  return studioSessionDateTimeText(epochMs) === text.trim() ? epochMs : undefined
}

/** The two hours before `now`. */
export function recentStudioSessionDateRange(now = Date.now()): StudioSessionDateRange {
  return { since: studioSessionDateTimeText(now - RECENT_WINDOW_MS), until: studioSessionDateTimeText(now) }
}

function studioSessionWindowOf(range: StudioSessionDateRange): { since: number; until: number } | undefined {
  const since = studioSessionDateTimeOf(range.since)
  const until = studioSessionDateTimeOf(range.until)
  if (since === undefined || until === undefined || since > until) return undefined
  // The inputs stop at the minute, and the last one counts in full.
  return { since, until: until + MINUTE_MS - 1 }
}

/** Why a typed window cannot be applied; null when it can. */
export function studioSessionDateRangeError(range: StudioSessionDateRange): string | null {
  if (range.since === '' || range.until === '') return '请输入完整的开始和结束时间'
  return studioSessionWindowOf(range) === undefined ? '请使用 YYYY/MM/DD HH:mm 格式，并检查时间顺序' : null
}

/** Every session, nothing singled out, no groups; 「清除」 comes back here. */
export function defaultStudioSessionListFilter(): StudioSessionListFilter {
  return {
    timeScope: 'all',
    range: recentStudioSessionDateRange(),
    anomalyOnly: false,
    erroredOnly: false,
    interceptedOnly: false,
    groupByUser: false,
  }
}

/** The query of the filter's window and turn statuses, for the list and the search alike; what the filter leaves open is absent. */
export function studioSessionListQuery(filter: StudioSessionListFilter): { since?: number; until?: number; status?: StudioSessionTurnStatus[] } {
  const status: StudioSessionTurnStatus[] = [
    ...filter.erroredOnly ? ['errored' as const] : [],
    ...filter.interceptedOnly ? ['intercepted' as const] : [],
  ]
  return {
    ...filter.timeScope === 'all' ? {} : studioSessionWindowOf(filter.range),
    ...status.length === 0 ? {} : { status },
  }
}

/**
 * The query string of a link into an agent's sessions.
 * @param range - when the turns looked for started, epoch ms, both ends included.
 * @param only - the turn status to single out.
 */
export function studioSessionListSearch(range: { since: number; until: number }, only?: StudioSessionTurnStatus): string {
  const params = new URLSearchParams({ since: String(range.since), until: String(range.until) })
  if (only !== undefined) params.set('only', only)
  return params.toString()
}

/** The filter a link of {@link studioSessionListSearch} asks for; the default one without it. */
export function studioSessionListFilterIn(params: URLSearchParams): StudioSessionListFilter {
  const only = params.get('only')
  const since = Number(params.get('since'))
  const until = Number(params.get('until'))
  return {
    ...defaultStudioSessionListFilter(),
    ...since > 0 && until >= since
      ? { timeScope: 'custom' as const, range: { since: studioSessionDateTimeText(since), until: studioSessionDateTimeText(until) } }
      : {},
    erroredOnly: only === 'errored',
    interceptedOnly: only === 'intercepted',
  }
}

/** The number on the 「筛选」 button; the default time scope does not count. */
export function activeStudioSessionFilterCount(filter: StudioSessionListFilter): number {
  return [filter.timeScope !== 'all', filter.anomalyOnly, filter.erroredOnly, filter.interceptedOnly, filter.groupByUser].filter(Boolean).length
}

/** The applied time scope in words: a window within today leaves the day out. */
export function studioSessionTimeScopeLabel(filter: StudioSessionListFilter, now = Date.now()): string {
  if (filter.timeScope === 'all') return '全部时间'
  if (filter.timeScope === 'recent') return '近 2 小时'
  const [sinceDay = '', sinceTime = ''] = filter.range.since.split(' ')
  const [untilDay = '', untilTime = ''] = filter.range.until.split(' ')
  const [today] = studioSessionDateTimeText(now).split(' ')
  if (sinceDay === untilDay) return `${sinceDay === today ? '' : `${sinceDay.slice(5)} `}${sinceTime} 至 ${untilTime}`
  return `${sinceDay.slice(5)} ${sinceTime} 至 ${untilDay.slice(5)} ${untilTime}`
}
