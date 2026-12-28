/**
 * 「深度评审」 on a session's page, for editors while the Studio shows the
 * flywheel: each turn's latest deep review beside the turn, picking turns
 * and starting a review of them, and the drawers a review opens. The session
 * page has no 飞轮 workspace, so this keeps the drawer on screen and gives
 * the drawers the little they need of a page. The reviews are read again
 * while one is on its way and a scoring process serves the agent. The most
 * turns one review takes is the deployment's, read once from the agent's
 * scoring state.
 * @module @lyteboat/studio-web/client/studio-session-review
 */

import { useCallback, useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react'
import type { StudioFlywheelIssue } from '@lyteboat/contracts/studio-flywheel'
import { studioApi, studioErrorCode, studioErrorMessage, studioErrorReason } from './studio-api-client.ts'
import { canEditStudioFlywheel, useStudioAuth } from './studio-auth-context.tsx'
import { useStudioPolling, useStudioReading } from './studio-call-state.ts'
import { useStudioAlert } from './studio-confirm-dialog.tsx'
import { StudioFlywheelDrawerHost } from './studio-flywheel-drawer-host.tsx'
import { studioFlywheelIssueCategory } from './studio-flywheel-issue-groups.ts'
import { studioFlywheelCategoryLabel } from './studio-flywheel-labels.ts'
import { studioFlywheelRefusalText } from './studio-flywheel-refusal-copy.ts'
import { STUDIO_FLYWHEEL_REVIEW_MAX_TURNS } from './studio-flywheel-review-slices.ts'
import {
  studioFlywheelReviewHumanText,
  studioFlywheelReviewLockText,
  studioFlywheelReviewStanding,
  studioFlywheelReviewsByTurn,
  studioFlywheelSessionRowBadge,
  studioFlywheelTurnsToReview,
  type StudioFlywheelReviewsByTurn,
  type StudioFlywheelSessionRowBadge,
} from './studio-flywheel-score-session.ts'
import type { StudioFlywheelDrawer, StudioFlywheelDrawerContext } from './studio-flywheel-workspace.ts'
import { StudioSessionDetailAction, StudioSessionDetailLine } from './studio-session-detail-table.tsx'
import { useStudioShell } from './studio-shell.tsx'
import { toggledStudioSet } from './studio-toggled-set.ts'

const SESSION_REVIEW_POLL_MS = 3000
const NO_REVIEWS: StudioFlywheelReviewsByTurn = new Map()

/** What the session page's parts need to show and start reviews; the page has one only for an editor while the Studio shows the flywheel. */
export interface StudioSessionReviewControls {
  reviews: StudioFlywheelReviewsByTurn
  /** Whether a person is picking turns. */
  selecting: boolean
  selectedTurns: ReadonlySet<number>
  toggleSelecting(): void
  toggleTurn(turn: number): void
  selectTurns(turns: readonly number[]): void
  /** The most turns one review takes: the deployment's limit, or the most any deployment allows while that is not read. */
  reviewMaxTurns: number
  /** Start a deep review of these turns of the session. */
  startReview(turns: readonly number[]): void
  /** Open the turn drawer on a review turn. */
  openReview(review: StudioFlywheelIssue): void
  /** The drawer on screen, when there is one. */
  drawer: StudioFlywheelDrawer | null
  drawerContext: StudioFlywheelDrawerContext
  closeDrawer(): void
}

/**
 * @param turns - the session's reviewable turns, in order.
 * @returns the controls; null for a viewer and while the Studio shows no flywheel, which asks the Studio nothing.
 */
export function useStudioSessionReview(agentId: string, sessionId: string, turns: readonly number[]): StudioSessionReviewControls | null {
  const { user } = useStudioAuth()
  const enabled = useStudioShell().flywheelShown === true && canEditStudioFlywheel(user?.role)
  const alert = useStudioAlert()
  const [selecting, setSelecting] = useState(false)
  const [selectedTurns, setSelectedTurns] = useState<ReadonlySet<number>>(() => new Set())
  const [drawer, setDrawer] = useState<StudioFlywheelDrawer | null>(null)
  const reading = useStudioReading(useCallback(async () => {
    if (!enabled) return null
    const [{ turns: reviewTurns }, { agents }] = await Promise.all([studioApi.flywheelSessionReviews(agentId, sessionId), studioApi.flywheelAgents()])
    return { reviews: studioFlywheelReviewsByTurn(reviewTurns), served: agents.find(agent => agent.agentId === agentId)?.served ?? false }
  }, [agentId, enabled, sessionId]))
  const { reload } = reading
  // The limit is part of the agent's scoring state, which is read by day; it is the same whatever the day.
  const reviewMaxTurns = useStudioReading(useCallback(async () => {
    if (!enabled) return null
    const { today } = await studioApi.flywheelAvailability(agentId)
    return (await studioApi.flywheelStatus(agentId, today)).reviewMaxTurns
  }, [agentId, enabled])).answer ?? STUDIO_FLYWHEEL_REVIEW_MAX_TURNS
  const reviews = reading.answer?.reviews ?? NO_REVIEWS
  const anyRunning = [...reviews.values()].some(review => studioFlywheelReviewStanding(review) === 'running')

  useStudioPolling(enabled && anyRunning && reading.answer?.served === true, reload, SESSION_REVIEW_POLL_MS)

  const startReview = useCallback((picked: readonly number[]) => {
    if (picked.length === 0) return
    void studioApi.createFlywheelReview({ agentId, turns: picked.map(turn => ({ sessionId, turn })) }).then(
      () => {
        setSelectedTurns(new Set())
        setSelecting(false)
        void reload()
      },
      (error: unknown) => alert({ title: '发起深度评审失败', message: studioFlywheelRefusalText('review', studioErrorCode(error), studioErrorMessage(error), studioErrorReason(error)), tone: 'danger' }),
    )
  }, [agentId, alert, reload, sessionId])

  const drawerContext = useMemo((): StudioFlywheelDrawerContext => ({
    agentId,
    editable: true,
    openDrawer: setDrawer,
    reloadWorkspace: () => void reload(),
    onReviewCreated: () => {
      setDrawer(null)
      void reload()
    },
  }), [agentId, reload])

  if (!enabled) return null
  return {
    reviews,
    selecting,
    selectedTurns,
    toggleSelecting: () => {
      setSelectedTurns(new Set(selecting ? [] : studioFlywheelTurnsToReview(turns, reviews)))
      setSelecting(!selecting)
    },
    toggleTurn: turn => setSelectedTurns(current => toggledStudioSet(current, turn)),
    selectTurns: picked => setSelectedTurns(new Set(picked)),
    reviewMaxTurns,
    startReview,
    openReview: review => setDrawer({ kind: 'turn', target: { sessionId: review.sessionId, turn: review.turn, issueId: review.id, reviewTurn: true } }),
    drawer,
    drawerContext,
    closeDrawer: () => setDrawer(null),
  }
}

/** The head button's icon: a magnifier over a check. */
export function StudioSessionReviewIcon() {
  return (
    <svg aria-hidden="true" fill="none" height="20" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="20">
      <path d="m8 11 2 2 4-4" />
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  )
}

function stopRowToggle(event: MouseEvent | KeyboardEvent): void {
  event.stopPropagation()
}

/**
 * What a turn's question shows in its status cell while turns are picked (a
 * checkbox) or when the row has no note of its own: the review's verdict,
 * which opens the review; where a review stands; or, for a turn with neither
 * a review nor a score, a button that reviews it, shown on hover.
 * @param badge - what {@link studioFlywheelSessionRowBadge} says of the turn, when it is not the automatic score, which the timeline draws itself.
 */
export function StudioSessionReviewCell({ turn, badge, controls }: {
  turn: number
  badge: Exclude<StudioFlywheelSessionRowBadge, { kind: 'score' }> | undefined
  controls: StudioSessionReviewControls
}) {
  if (controls.selecting) {
    const lock = studioFlywheelReviewLockText(controls.reviews.get(turn))
    return (
      <span className="sd-select" onClick={stopRowToggle} onKeyDown={stopRowToggle}>
        <input
          aria-label={`选中第 ${String(turn)} 轮`}
          checked={controls.selectedTurns.has(turn)}
          disabled={lock !== null}
          onChange={() => controls.toggleTurn(turn)}
          title={lock ?? undefined}
          type="checkbox"
        />
      </span>
    )
  }
  if (badge === undefined) {
    return (
      <button
        className="sd-hover-act"
        onClick={(event) => {
          event.stopPropagation()
          controls.startReview([turn])
        }}
        onKeyDown={stopRowToggle}
        title="对这一轮发起深度评审"
        type="button"
      >
        评审
      </button>
    )
  }
  if (badge.kind === 'standing') return <span className={`sd-${badge.tone}`}>{badge.text}</span>
  return (
    <button
      className="sd-verdict-hit"
      onClick={(event) => {
        event.stopPropagation()
        controls.openReview(badge.review)
      }}
      onKeyDown={stopRowToggle}
      title={badge.title}
      type="button"
    >
      <span className={`sd-verdict ${badge.tone}`}>{badge.text}</span>
    </button>
  )
}

/** The 评审 line, and the 问题 line under it, in the detail of a turn's question. */
export function StudioSessionReviewLines({ turn, controls }: { turn: number; controls: StudioSessionReviewControls }) {
  const review = controls.reviews.get(turn)
  const badge = studioFlywheelSessionRowBadge(review, undefined)
  const start = (): void => controls.startReview([turn])
  if (review !== undefined && badge?.kind === 'review') {
    const category = studioFlywheelIssueCategory(review)
    const human = studioFlywheelReviewHumanText(review)
    const summary = review.review?.summary
    return (
      <>
        <StudioSessionDetailLine label="评审">
          <span className={`sd-verdict ${badge.tone}`}>{badge.text}</span>
          {category !== null && <span className="sd-tag">{studioFlywheelCategoryLabel(category)}</span>}
          {human !== null && <span className={review.confirmState === 'pending' ? 'sd-warn' : 'sd-muted'}>{human}</span>}
          <span className="sdt-go"><StudioSessionDetailAction onClick={() => controls.openReview(review)}>评审详情</StudioSessionDetailAction></span>
        </StudioSessionDetailLine>
        {summary !== undefined && summary !== '' && <StudioSessionDetailLine label="问题"><span className="sdt-wrap">{summary}</span></StudioSessionDetailLine>}
      </>
    )
  }
  const locked = studioFlywheelReviewLockText(review) !== null
  if (badge?.kind === 'standing') {
    return (
      <StudioSessionDetailLine label="评审">
        <span className={`sd-${badge.tone}`}>{badge.text}</span>
        {badge.tone === 'err' && !locked && <span className="sdt-go"><StudioSessionDetailAction onClick={start}>重评</StudioSessionDetailAction></span>}
      </StudioSessionDetailLine>
    )
  }
  return (
    <StudioSessionDetailLine label="评审">
      <span className="sd-muted">未评</span>
      {!locked && <span className="sdt-go"><StudioSessionDetailAction onClick={start}>评审这一轮</StudioSessionDetailAction></span>}
    </StudioSessionDetailLine>
  )
}

/** The bar under the timeline while turns are picked. */
export function StudioSessionReviewBar({ turns, controls }: { turns: readonly number[]; controls: StudioSessionReviewControls }) {
  const { selectedTurns, reviews, reviewMaxTurns } = controls
  const pickable = turns.filter(turn => studioFlywheelReviewLockText(reviews.get(turn)) === null)
  const allPicked = pickable.length > 0 && pickable.every(turn => selectedTurns.has(turn))
  const tooMany = selectedTurns.size > reviewMaxTurns
  return (
    <div className="sd-select-bar">
      <span>{selectedTurns.size} 轮已选</span>
      <button className="action-button" onClick={() => controls.selectTurns(allPicked ? [] : pickable)} type="button">{allPicked ? '取消全选' : '全选本会话'}</button>
      <span className="sd-select-bar-gap" />
      <button className="action-button" onClick={controls.toggleSelecting} type="button">取消</button>
      <button
        className="action-button action-button-primary"
        disabled={selectedTurns.size === 0 || tooMany}
        onClick={() => controls.startReview([...selectedTurns].sort((a, b) => a - b))}
        title={tooMany ? `一次最多评审 ${String(reviewMaxTurns)} 轮` : undefined}
        type="button"
      >
        评审选中的 {selectedTurns.size} 轮
      </button>
    </div>
  )
}

/** The drawer a review opened from the session page, when one is on screen. */
export function StudioSessionReviewDrawer({ controls }: { controls: StudioSessionReviewControls }) {
  if (controls.drawer === null) return null
  return <StudioFlywheelDrawerHost context={controls.drawerContext} drawer={controls.drawer} onClose={controls.closeDrawer} />
}
