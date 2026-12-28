/**
 * The drawer of one deep review: its figures and its turns.
 * @module @lyteboat/studio-web/client/studio-flywheel-review-drawer
 */

import type { StudioFlywheelDrawerContext } from './studio-flywheel-workspace.ts'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

/** @param reviewId - the review to show. */
export function StudioFlywheelReviewDrawer({ context, reviewId, onClose }: { context: StudioFlywheelDrawerContext; reviewId: string; onClose(): void }) {
  void [context, reviewId]
  return (
    <StudioSideDrawer onClose={onClose} title="深度评审" width={880}>
      <div className="flywheel-empty">没有符合条件的轮次</div>
    </StudioSideDrawer>
  )
}
