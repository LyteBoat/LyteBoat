/**
 * One session's detail: its head (the title, who and how big, and the buttons
 * for the session's facts, its stored log, and every row at once), the stored
 * log when asked for, and the timeline, with the flywheel's score on each
 * judged turn while the Studio shows the flywheel; an editor also sees each
 * turn's deep review, and picks turns to review with the head's 「深度评审」.
 * Mounted per session, so what is opened starts fresh with each.
 * @module @lyteboat/studio-web/client/studio-session-detail
 */

import { useCallback, useMemo, useState, type ReactNode } from 'react'
import type { LyteboatRequestOwner } from '@lyteboat/contracts'
import type { StudioSessionDetail } from '@lyteboat/contracts/studio'
import { studioApi } from './studio-api-client.ts'
import { useStudioCall } from './studio-call-state.ts'
import { StudioCopyButton } from './studio-code-body.tsx'
import { useStudioFlywheelSessionScores } from './studio-flywheel-score-reading.ts'
import { studioFlywheelReviewableTurnOf } from './studio-flywheel-score-session.ts'
import { CollapseAllIcon, ExpandAllIcon, InfoIcon, RawRecordIcon } from './studio-icons.tsx'
import { StudioSessionInfoDrawer } from './studio-session-info-drawer.tsx'
import { StudioSessionOwnerBadge } from './studio-session-owner.tsx'
import { StudioSessionReviewBar, StudioSessionReviewDrawer, StudioSessionReviewIcon, useStudioSessionReview } from './studio-session-review.tsx'
import { StudioSessionRawPanel, StudioSessionRecordDrawer, studioSessionJsonl } from './studio-session-raw.tsx'
import { studioSessionFiguresOf, studioSessionRowsOf, studioSessionTimestampText, type StudioSessionFigures } from './studio-session-rows.ts'
import { StudioSessionTimeline, studioSessionRowOpens } from './studio-session-timeline.tsx'
import { toggledStudioSet } from './studio-toggled-set.ts'

/** The session picked in the list, as the list knows it, or the one a link names. */
export interface StudioSessionSelection {
  sessionId: string
  firstMessage?: string
  owner?: LyteboatRequestOwner
  /** The turn a link asked for. */
  linkedTurn?: number
}

/** dsh names a session `session-<uuid>`; the short form is the uuid's first 8 characters. */
function studioShortSessionId(sessionId: string): string {
  return sessionId.replace(/^session-/u, '').slice(0, 8)
}

/** A button of the head: an icon whose tooltip is its name. */
function StudioSessionHeadButton({ label, pressed, disabled = false, onClick, children }: { label: string; pressed?: boolean; disabled?: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button aria-label={label} aria-pressed={pressed} className={`sd-icon-button${pressed === true ? ' on' : ''}`} data-tip={label} disabled={disabled} onClick={onClick} type="button">
      {children}
    </button>
  )
}

function StudioSessionMeta({ selection, detail, figures }: { selection: StudioSessionSelection; detail: StudioSessionDetail | null; figures: StudioSessionFigures }) {
  const owner = detail?.summary.owner ?? selection.owner
  return (
    <div className="sd-meta">
      <span className="sd-meta-id mono" title={selection.sessionId}>
        #{studioShortSessionId(selection.sessionId)}
        <StudioCopyButton title="会话 ID" value={selection.sessionId} />
      </span>
      {owner !== undefined && <span>{owner.id}</span>}
      <StudioSessionOwnerBadge owner={owner} />
      {detail !== null && <span>{detail.summary.turnCount} 轮，{detail.summary.messageCount} 条</span>}
      {figures.toolCalls > 0 && (
        <span>
          工具 {figures.toolCalls} 次
          {figures.toolErrors > 0 && <>，<span className="sd-err">{figures.toolErrors} 次出错</span></>}
        </span>
      )}
      {detail !== null && <span className="sd-meta-wide">开始 <span className="mono">{studioSessionTimestampText(detail.summary.createdAt)}</span></span>}
    </div>
  )
}

/** Every row that opens, opened or closed at once, or one at a time. */
function useStudioSessionExpansion(openable: readonly number[]) {
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set())
  const allExpanded = openable.length > 0 && openable.every(index => expanded.has(index))
  return {
    expanded,
    allExpanded,
    toggle: (index: number): void => setExpanded(current => toggledStudioSet(current, index)),
    toggleAll: (): void => setExpanded(allExpanded ? new Set() : new Set(openable)),
  }
}

/**
 * The detail of a session.
 * @param rawOpen - whether the stored log shows over the timeline; the section keeps it, so picking a session closes it.
 */
export function StudioSessionPane({ agentId, selection, traceTemplate, rawOpen, onToggleRaw }: {
  agentId: string
  selection: StudioSessionSelection
  traceTemplate: string | undefined
  rawOpen: boolean
  onToggleRaw(): void
}) {
  const { sessionId } = selection
  const { answer: detail, error } = useStudioCall(useCallback(() => studioApi.sessionDetail(agentId, sessionId), [agentId, sessionId]))
  const raw = useStudioCall(useCallback(async () => rawOpen ? await studioApi.sessionRaw(agentId, sessionId) : null, [agentId, rawOpen, sessionId]))
  const rawText = useMemo(() => raw.answer === null ? '' : studioSessionJsonl(raw.answer), [raw.answer])
  const rows = useMemo(() => studioSessionRowsOf(detail?.items ?? []), [detail])
  const figures = useMemo(() => studioSessionFiguresOf(detail?.items ?? []), [detail])
  const scores = useStudioFlywheelSessionScores(agentId, sessionId)
  const reviewableTurns = useMemo(() => [...new Set(rows.flatMap((row) => {
    const turn = studioFlywheelReviewableTurnOf(row.item)
    return turn === undefined ? [] : [turn]
  }))], [rows])
  const review = useStudioSessionReview(agentId, sessionId, reviewableTurns)
  const openable = useMemo(() => rows.flatMap((row, index) => studioSessionRowOpens(row) ? [index] : []), [rows])
  const { expanded, allExpanded, toggle, toggleAll } = useStudioSessionExpansion(openable)
  const [infoOpen, setInfoOpen] = useState(false)
  const [recordIndex, setRecordIndex] = useState<number | null>(null)
  const recordRow = recordIndex === null ? undefined : rows[recordIndex]
  const title = selection.firstMessage ?? sessionId
  const problem = error ?? raw.error
  const loading = detail === null && error === null

  return (
    <>
      <div aria-atomic="true" aria-live="polite" className="sr-only">{loading ? '载入中' : `正在查看会话 ${title}`}</div>
      {problem !== null && <div aria-live="assertive" className="feedback-banner" role="alert">{problem}</div>}
      <div className="editor-sheet">
        <div className="sd-head">
          <div className="sd-title-row">
            <div className="sd-title" title={title}>{title}</div>
            <div className="sd-actions">
              <StudioSessionHeadButton disabled={detail === null} label="会话信息" onClick={() => setInfoOpen(true)}><InfoIcon /></StudioSessionHeadButton>
              <StudioSessionHeadButton label={rawOpen ? '收起原始记录' : '原始记录'} onClick={onToggleRaw} pressed={rawOpen}><RawRecordIcon /></StudioSessionHeadButton>
              <span aria-hidden="true" className="sd-actions-sep" />
              {review !== null && (
                <StudioSessionHeadButton disabled={detail === null} label={review.selecting ? '退出深度评审' : '深度评审'} onClick={review.toggleSelecting} pressed={review.selecting}>
                  <StudioSessionReviewIcon />
                </StudioSessionHeadButton>
              )}
              <StudioSessionHeadButton disabled={detail === null} label={allExpanded ? '全部收起' : '全部展开'} onClick={toggleAll}>
                {allExpanded ? <CollapseAllIcon /> : <ExpandAllIcon />}
              </StudioSessionHeadButton>
            </div>
          </div>
          <StudioSessionMeta detail={detail} figures={figures} selection={selection} />
        </div>
        {rawOpen && <StudioSessionRawPanel sessionId={sessionId} text={rawText} />}
        {loading && <div className="empty-surface">载入中…</div>}
        {detail !== null && (
          <StudioSessionTimeline
            expanded={expanded}
            linkedTurn={selection.linkedTurn}
            onOpenRecord={setRecordIndex}
            onToggle={toggle}
            review={review}
            rows={rows}
            scores={scores}
            traceTemplate={traceTemplate}
          />
        )}
        {detail !== null && review !== null && review.selecting && <StudioSessionReviewBar controls={review} turns={reviewableTurns} />}
      </div>
      {infoOpen && detail !== null && <StudioSessionInfoDrawer detail={detail} figures={figures} onClose={() => setInfoOpen(false)} />}
      {review !== null && <StudioSessionReviewDrawer controls={review} />}
      {recordIndex !== null && recordRow !== undefined && (
        <StudioSessionRecordDrawer agentId={agentId} index={recordIndex} onClose={() => setRecordIndex(null)} row={recordRow} sessionId={sessionId} />
      )}
    </>
  )
}
