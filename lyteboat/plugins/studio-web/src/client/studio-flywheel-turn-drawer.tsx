/**
 * 单轮详情, the drawer of one turn: its question, its scores, its transcript,
 * and, for editors and admins, its review and its issue.
 * @module @lyteboat/studio-web/client/studio-flywheel-turn-drawer
 */

import type { StudioFlywheelDrawerContext, StudioFlywheelTurnTarget } from './studio-flywheel-workspace.ts'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

/**
 * @param target - the turn to show.
 * @param onBack - returns to the drawer this one was opened from; absent when it was opened from a page.
 */
export function StudioFlywheelTurnDrawer({ context, target, onBack, onClose }: {
  context: StudioFlywheelDrawerContext
  target: StudioFlywheelTurnTarget
  onBack?: () => void
  onClose(): void
}) {
  void [context, target]
  return (
    <StudioSideDrawer onClose={onClose} title="单轮详情" width={640} {...onBack === undefined ? {} : { onBack }}>
      <div className="flywheel-col-empty flywheel-plain">没有自动评分</div>
    </StudioSideDrawer>
  )
}
