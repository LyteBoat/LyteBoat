/**
 * The 飞轮 page's tabs as its head lists them: the ones the user may see, the
 * 问题 tab with the count of issues nobody has confirmed or rejected.
 * @module @lyteboat/studio-web/client/studio-flywheel-header-tabs
 */

import { studioFlywheelTabsFor, type StudioFlywheelTabId } from './studio-flywheel-workspace.ts'

/**
 * @param editable - whether the user may see reviews and issues.
 * @param openIssues - the agent's issues nobody decided about; null while unknown or hidden from the user.
 * @returns the tabs in the head's order; 问题 carries the count when it is above zero.
 */
export function studioFlywheelHeaderTabs(editable: boolean, openIssues: number | null): { id: StudioFlywheelTabId; label: string; undated: boolean; count?: string }[] {
  return studioFlywheelTabsFor(editable).map(({ id, label, undated }) => ({ id, label, undated, ...id === 'issues' && openIssues !== null && openIssues > 0 ? { count: String(openIssues) } : {} }))
}
