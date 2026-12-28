/**
 * 问题, the 飞轮 page's third tab: the agent's issue ledger, for editors and
 * admins.
 * @module @lyteboat/studio-web/client/studio-flywheel-issues-tab
 */

import type { StudioFlywheelWorkspace } from './studio-flywheel-workspace.ts'

/** The tab's content. */
export function StudioFlywheelIssuesTab({ workspace }: { workspace: StudioFlywheelWorkspace }) {
  void workspace
  return <div className="flywheel-empty">当前筛选下没有问题</div>
}
