/**
 * The one drawer a page of the flywheel shows at a time, picked by its kind.
 * A turn drawer opened from another drawer goes back to it; every other
 * drawer only closes.
 * @module @lyteboat/studio-web/client/studio-flywheel-drawer-host
 */

import { StudioFlywheelCaseDrawer } from './studio-flywheel-case-drawer.tsx'
import { StudioFlywheelNewReviewDrawer } from './studio-flywheel-new-review-drawer.tsx'
import { StudioFlywheelReviewDrawer } from './studio-flywheel-review-drawer.tsx'
import { StudioFlywheelRunDrawer } from './studio-flywheel-run-drawer.tsx'
import { StudioFlywheelTurnDrawer } from './studio-flywheel-turn-drawer.tsx'
import type { StudioFlywheelDrawer, StudioFlywheelDrawerContext } from './studio-flywheel-workspace.ts'

/**
 * @param context - what the hosting page gives its drawers.
 * @param drawer - the drawer to show.
 * @param onClose - closes it.
 */
export function StudioFlywheelDrawerHost({ context, drawer, onClose }: { context: StudioFlywheelDrawerContext; drawer: StudioFlywheelDrawer; onClose(): void }) {
  switch (drawer.kind) {
    case 'turn': {
      const { returnTo } = drawer
      // Keyed by the turn, so opening another turn from this drawer starts from that turn's own state.
      const key = `${drawer.target.sessionId}:${String(drawer.target.turn)}:${drawer.target.issueId ?? ''}`
      return <StudioFlywheelTurnDrawer context={context} key={key} onClose={onClose} target={drawer.target} {...returnTo === undefined ? {} : { onBack: () => context.openDrawer(returnTo) }} />
    }
    case 'run': return <StudioFlywheelRunDrawer agentName={drawer.agentName} context={context} day={drawer.day} onClose={onClose} />
    case 'newReview': return <StudioFlywheelNewReviewDrawer context={context} day={drawer.day} onClose={onClose} />
    case 'review': return <StudioFlywheelReviewDrawer context={context} key={drawer.reviewId} onClose={onClose} reviewId={drawer.reviewId} />
    case 'case': return <StudioFlywheelCaseDrawer context={context} issueIds={drawer.issueIds} onClose={onClose} />
  }
}
