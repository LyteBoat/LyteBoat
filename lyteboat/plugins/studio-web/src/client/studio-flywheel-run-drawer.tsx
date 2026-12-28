/**
 * 运行, the drawer of one day's scoring: the switches, the rate, the
 * progress, and the day's jobs.
 * @module @lyteboat/studio-web/client/studio-flywheel-run-drawer
 */

import type { StudioFlywheelDrawerContext } from './studio-flywheel-workspace.ts'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

/** @param day - the day whose scoring the drawer shows, in the agent's time zone. */
export function StudioFlywheelRunDrawer({ context, day, onClose }: { context: StudioFlywheelDrawerContext; day: string; onClose(): void }) {
  void context
  return (
    <StudioSideDrawer onClose={onClose} title={`运行 · ${day}`} width={880}>
      <div className="flywheel-empty">当前筛选下没有任务</div>
    </StudioSideDrawer>
  )
}
