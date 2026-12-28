/**
 * 发起评审, the drawer that starts a deep review of the turns of one day that
 * a condition matches.
 * @module @lyteboat/studio-web/client/studio-flywheel-new-review-drawer
 */

import type { StudioFlywheelDrawerContext } from './studio-flywheel-workspace.ts'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

/** @param day - the day the drawer opens on, in the agent's time zone. */
export function StudioFlywheelNewReviewDrawer({ context, day, onClose }: { context: StudioFlywheelDrawerContext; day: string; onClose(): void }) {
  void [context, day]
  return (
    <StudioSideDrawer onClose={onClose} title="发起评审" width={520}>
      <div className="flywheel-empty">这一天这个条件没有轮次</div>
    </StudioSideDrawer>
  )
}
