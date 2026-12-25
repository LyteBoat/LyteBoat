/**
 * What the 业务洞察 page's parts share: where the page lives, its tabs, and
 * the workspace the page hands each tab. The page is one agent's:
 * `/business/:agentId/:tab`, with the days in the query as every dated page
 * has them (`day`, and `from` for a span).
 * @module @lyteboat/studio-web/client/studio-insight-workspace
 */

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

/** What the page hands each tab. */
export interface StudioInsightWorkspace {
  agentId: string
  /** The agent's display name. */
  agentName: string
  /** Whether the user may merge demands and regenerate a report. */
  editable: boolean
}
