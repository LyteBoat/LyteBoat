/**
 * 转评测用例, the drawer that turns issues into eval cases: each issue's
 * redacted draft, edited and written into the agent's `evals/`.
 * @module @lyteboat/studio-web/client/studio-flywheel-case-drawer
 */

import type { StudioFlywheelDrawerContext } from './studio-flywheel-workspace.ts'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

/** @param issueIds - the issues to write cases for. */
export function StudioFlywheelCaseDrawer({ context, issueIds, onClose }: { context: StudioFlywheelDrawerContext; issueIds: readonly string[]; onClose(): void }) {
  void context
  return (
    <StudioSideDrawer onClose={onClose} subtitle={`${String(issueIds.length)} 条`} title="转评测用例" width={880}>
      <div className="flywheel-sanitize-bar">
        <span className="badge flywheel-badge-plain">手机号、身份证号、邮箱、账号已替换</span>
      </div>
    </StudioSideDrawer>
  )
}
