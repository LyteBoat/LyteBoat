/**
 * 深度评审, the 飞轮 page's second tab: the agent's deep reviews, for editors
 * and admins.
 * @module @lyteboat/studio-web/client/studio-flywheel-reviews-tab
 */

import type { StudioFlywheelWorkspace } from './studio-flywheel-workspace.ts'

/** The tab's content. */
export function StudioFlywheelReviewsTab({ workspace }: { workspace: StudioFlywheelWorkspace }) {
  void workspace
  return <div className="flywheel-empty">还没有深度评审</div>
}
