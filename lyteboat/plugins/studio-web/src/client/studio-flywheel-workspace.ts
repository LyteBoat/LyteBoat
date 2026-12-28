/**
 * What the 飞轮 page's parts share: where the page lives, its tabs and who
 * sees which, the links into 对话明细 and 问题, the one drawer a page shows at
 * a time, and the workspace the page hands each tab. The page is one agent's:
 * `/rsi/:agentId/:tab`. 对话明细 keeps its days and its conditions in the
 * query, so a link into it from another page is a URL.
 * @module @lyteboat/studio-web/client/studio-flywheel-workspace
 */

import type { FlywheelIssueStatus, FlywheelTurnFilter } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelAlignment, StudioFlywheelStatus } from '@lyteboat/contracts/studio-flywheel'
import { studioWithDayRange, type StudioDayRange } from './studio-days.ts'

/** The page's root path. */
export const STUDIO_FLYWHEEL_PATH = '/rsi'

/**
 * The page's tabs, in the order the header lists them; the first is the
 * default. An `editorOnly` tab is listed for editors and admins only, and an
 * `undated` tab's content does not follow the days, so the header shows no
 * date range on it.
 */
export const STUDIO_FLYWHEEL_TABS = [
  { id: 'turns', label: '对话明细', editorOnly: false, undated: false },
  { id: 'reviews', label: '深度评审', editorOnly: true, undated: true },
  { id: 'issues', label: '问题', editorOnly: true, undated: true },
] as const

/** One of {@link STUDIO_FLYWHEEL_TABS}. */
export type StudioFlywheelTabId = typeof STUDIO_FLYWHEEL_TABS[number]['id']

/**
 * @param editable - whether the user may see reviews and issues.
 * @returns the tabs the header lists for that user.
 */
export function studioFlywheelTabsFor(editable: boolean): typeof STUDIO_FLYWHEEL_TABS[number][] {
  return STUDIO_FLYWHEEL_TABS.filter(tab => editable || !tab.editorOnly)
}

/**
 * @param segment - the path's tab segment.
 * @param editable - whether the user may see reviews and issues.
 * @returns the tab the page shows: the one the segment names when the user may see it, else 对话明细.
 */
export function studioFlywheelTabOf(segment: string | undefined, editable: boolean): StudioFlywheelTabId {
  return studioFlywheelTabsFor(editable).find(tab => tab.id === segment)?.id ?? STUDIO_FLYWHEEL_TABS[0].id
}

/**
 * @param agentId - the agent.
 * @param tab - the tab.
 * @param search - the query, with its `?`, or empty.
 * @returns the path of that agent's tab.
 */
export function studioFlywheelPath(agentId: string, tab: StudioFlywheelTabId, search = ''): string {
  return `${STUDIO_FLYWHEEL_PATH}/${encodeURIComponent(agentId)}/${tab}${search}`
}

/**
 * @param search - a query, with or without its `?`.
 * @returns the query's days alone, with their `?`, or empty: what a link to another tab or another agent keeps of 对话明细's URL.
 */
export function studioFlywheelDaysSearch(search: string): string {
  const params = new URLSearchParams(search)
  const days = new URLSearchParams()
  for (const key of ['day', 'from']) {
    const day = params.get(key)
    if (day !== null) days.set(key, day)
  }
  const text = days.toString()
  return text === '' ? '' : `?${text}`
}

/**
 * A turn filter as query parameters, the form 对话明细's URL and
 * `GET flywheel/evaluations` both take: each condition under its own name,
 * a flag as `1`, a blank search left out.
 */
export function studioFlywheelTurnFilterQuery(filter: FlywheelTurnFilter): { [key: string]: string } {
  const query: { [key: string]: string } = {}
  for (const [key, value] of Object.entries(filter)) {
    if (value === true) query[key] = '1'
    else if (typeof value === 'string' && value.trim() !== '') query[key] = value
  }
  return query
}

/**
 * @param agentId - the agent.
 * @param range - the days to list.
 * @param filter - the conditions to list by; none lists every judged turn of the days.
 * @returns the path of the agent's 对话明细 with those days and conditions.
 */
export function studioFlywheelTurnsPath(agentId: string, range: StudioDayRange, filter: FlywheelTurnFilter = {}): string {
  const search = studioWithDayRange(new URLSearchParams(studioFlywheelTurnFilterQuery(filter)), range)
  return studioFlywheelPath(agentId, 'turns', `?${search.toString()}`)
}

/**
 * @param agentId - the agent.
 * @param status - the status segment to open; absent opens every issue.
 * @param range - the days the page keeps for its dated tab; the issues themselves follow no days.
 * @returns the path of the agent's 问题 tab.
 */
export function studioFlywheelIssuesPath(agentId: string, status?: FlywheelIssueStatus, range?: StudioDayRange): string {
  const statusParams = new URLSearchParams(status === undefined ? {} : { status })
  const search = (range === undefined ? statusParams : studioWithDayRange(statusParams, range)).toString()
  return studioFlywheelPath(agentId, 'issues', search === '' ? '' : `?${search}`)
}

/** The turn the turn drawer shows; `issueId` names the review turn to show beside it, and without it an editor sees the turn's latest. */
export type StudioFlywheelTurnTarget = {
  sessionId: string
  turn: number
  issueId?: string
  /** Set when the turn is opened as a review's turn: the drawer then names it by when it was asked and its skill, not by its session. */
  reviewTurn?: true
}

/**
 * The drawer a page shows; one at a time. `turn`: 单轮详情, with the drawer
 * its 返回 goes back to when it was opened from one. `run`: 运行, the scoring
 * of one day. `newReview`: 发起评审, opening on one day. `review`: a deep
 * review's turns. `case`: 转评测用例 for the issues named.
 */
export type StudioFlywheelDrawer =
  | { kind: 'turn'; target: StudioFlywheelTurnTarget; returnTo?: StudioFlywheelDrawer }
  | { kind: 'run'; day: string; agentName: string }
  | { kind: 'newReview'; day: string }
  | { kind: 'review'; reviewId: string }
  | { kind: 'case'; issueIds: string[] }

/** What a drawer needs of the page that hosts it; the session page hosts drawers with this much and no workspace. */
export interface StudioFlywheelDrawerContext {
  agentId: string
  /** Whether the user may see reviews and issues, and write. */
  editable: boolean
  /** Show a drawer in place of the one on screen. */
  openDrawer(drawer: StudioFlywheelDrawer): void
  /** Read the page again after a write: the header's counts, the statistics, and the tab on screen. */
  reloadWorkspace(): void
  /** A deep review was started; the page shows where it runs. */
  onReviewCreated(reviewId: string): void
}

/** What the 飞轮 page hands each tab. */
export interface StudioFlywheelWorkspace extends StudioFlywheelDrawerContext {
  /** The agent's display name. */
  agentName: string
  /** The days the page shows, in the agent's time zone. */
  range: StudioDayRange
  /** The range's statistics; null until they are first read. */
  alignment: StudioFlywheelAlignment | null
  /** The scoring state on the range's last day. */
  status: StudioFlywheelStatus
  /** Changes whenever the page reads again; a tab's own readings follow it. */
  refreshKey: number
  /** Show other days. */
  selectRange(range: StudioDayRange): void
  /** Open 对话明细 on the page's days with these conditions. */
  openTurns(filter: FlywheelTurnFilter): void
  /** Open the 问题 tab. */
  openIssues(): void
}
