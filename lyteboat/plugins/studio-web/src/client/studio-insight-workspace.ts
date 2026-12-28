/**
 * What the 业务洞察 page's parts share: where the page lives, its tabs, the
 * agent `/business` opens, and the workspace the page hands each tab. The
 * page is one agent's: `/business/:agentId/:tab`, with the days in the query
 * as every dated page has them (`day`, and `from` for a span).
 * @module @lyteboat/studio-web/client/studio-insight-workspace
 */

import type { StudioFlywheelAgent, StudioFlywheelAlignment } from '@lyteboat/contracts/studio-flywheel'
import type { StudioDayRange } from './studio-days.ts'
import type { StudioFlywheelDrawer } from './studio-flywheel-workspace.ts'

/** The page's root path. */
export const STUDIO_INSIGHT_PATH = '/business'

/** The page's tabs, in the order the header lists them; the first is the default. */
export const STUDIO_INSIGHT_TABS = [
  { id: 'overview', label: '总览' },
  { id: 'radar', label: '能力雷达' },
  { id: 'mind', label: '用户心智' },
  { id: 'report', label: '日报' },
] as const

/** One of {@link STUDIO_INSIGHT_TABS}. */
export type StudioInsightTabId = typeof STUDIO_INSIGHT_TABS[number]['id']

/** The tab a path segment names, or null when it names none. */
export function studioInsightTabOf(segment: string | undefined): StudioInsightTabId | null {
  return STUDIO_INSIGHT_TABS.find(tab => tab.id === segment)?.id ?? null
}

/**
 * @param agentId - the agent.
 * @param tab - the tab.
 * @param search - the query to keep, with its `?`, or empty.
 * @returns the path of that agent's tab.
 */
export function studioInsightPath(agentId: string, tab: StudioInsightTabId, search = ''): string {
  return `${STUDIO_INSIGHT_PATH}/${encodeURIComponent(agentId)}/${tab}${search}`
}

/**
 * @param agents - the agents the flywheel knows, in the order it lists them.
 * @param lastAgentId - the agent the user last had open, or null.
 * @returns the agent `/business` opens: the last one when the flywheel knows it, else the first; null when it knows none.
 */
export function studioInsightLandingAgentId(agents: readonly StudioFlywheelAgent[], lastAgentId: string | null): string | null {
  return (agents.find(agent => agent.agentId === lastAgentId) ?? agents[0])?.agentId ?? null
}

/** What the page hands each tab. */
export interface StudioInsightWorkspace {
  agentId: string
  /** The agent's display name. */
  agentName: string
  /** Whether the user may merge demands and regenerate a report. */
  editable: boolean
  /** The days the page shows, in the agent's time zone. */
  range: StudioDayRange
  /** The range's statistics; null until they are first read. */
  alignment: StudioFlywheelAlignment | null
  /** The agent's issues nobody has confirmed or rejected, whatever the day; null for a user who may not see issues. */
  openIssues: number | null
  /** Changes whenever the page reads again; a tab's own readings follow it. */
  refreshKey: number
  /** Show other days. */
  selectRange(range: StudioDayRange): void
  /** Read everything on the page again. */
  reload(): void
  /** Show a drawer of the flywheel over the page, in place of the one on screen. */
  openDrawer(drawer: StudioFlywheelDrawer): void
}
