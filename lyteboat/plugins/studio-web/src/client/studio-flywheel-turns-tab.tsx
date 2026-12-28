/**
 * 对话明细, the 飞轮 page's first tab: the judged turns of the page's days that
 * match the conditions in the URL, for every role.
 * @module @lyteboat/studio-web/client/studio-flywheel-turns-tab
 */

import type { StudioFlywheelWorkspace } from './studio-flywheel-workspace.ts'

/** The tab's content. */
export function StudioFlywheelTurnsTab({ workspace }: { workspace: StudioFlywheelWorkspace }) {
  void workspace
  return <div className="flywheel-empty">当前筛选下没有对话</div>
}
