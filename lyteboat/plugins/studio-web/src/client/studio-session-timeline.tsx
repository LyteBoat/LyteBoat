/**
 * A session's timeline: one line per row (who, what, whether it needs a look,
 * when), a rule where a new turn begins, and the row's detail under it once
 * opened. Skill activations, side model calls, compaction markers, and the end
 * of a turn that left nothing else are rows only lyteboat has. A linked turn is scrolled to and marked.
 * A judged turn's question shows the turn's automatic score where the row has nothing else to say;
 * for an editor it shows the turn's deep review instead once there is one, and a checkbox while turns are picked for a review.
 * @module @lyteboat/studio-web/client/studio-session-timeline
 */

import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { StudioFlywheelTurnScore } from '@lyteboat/contracts/studio-flywheel'
import { StudioFlywheelScoreBadge } from './studio-flywheel-score-badge.tsx'
import { studioFlywheelReviewableTurnOf, studioFlywheelScoreOfRow, studioFlywheelSessionRowBadge, type StudioFlywheelScoresByTurn } from './studio-flywheel-score-session.ts'
import { ChevronRightIcon } from './studio-icons.tsx'
import { summarizeStudioSessionText } from './studio-session-format.ts'
import { StudioSessionRowDetail } from './studio-session-item-detail.tsx'
import { StudioSessionReviewCell, StudioSessionReviewLines, type StudioSessionReviewControls } from './studio-session-review.tsx'
import {
  studioSessionRowIndexOfTurn,
  studioSessionRowNotes,
  studioSessionTimestampText,
  type StudioSessionRow,
  type StudioSessionRowNote,
} from './studio-session-rows.ts'
import './studio-lyteboat-session.css'

const STUDIO_SESSION_ROLE_LABELS: Record<StudioSessionRow['item']['kind'], string> = {
  user: '用户',
  assistant: '助手',
  tool: '工具',
  skill: '技能',
  aux: '旁路',
  compaction: '压缩',
  'turn-end': '结束',
}

/** Whether a row marks something about the session rather than show what was said or done. */
function isStudioSessionMarker(kind: StudioSessionRow['item']['kind']): boolean {
  return kind === 'compaction' || kind === 'turn-end'
}

/** Who a row is about, as its line and its raw record's caption say it. */
export function studioSessionRoleLabel({ item }: StudioSessionRow): string {
  return STUDIO_SESSION_ROLE_LABELS[item.kind]
}

/** Whether a row opens to a detail; a marker says all it knows on its line. */
export function studioSessionRowOpens({ item }: StudioSessionRow): boolean {
  return !isStudioSessionMarker(item.kind)
}

/** A row's line and, for its tooltip, the same in full. */
function studioSessionRowSummary({ item }: StudioSessionRow): { line: string; full: string } {
  switch (item.kind) {
    case 'user': return { line: summarizeStudioSessionText(item.text), full: item.text }
    case 'assistant': return { line: item.text === '' ? '（无回复文本）' : summarizeStudioSessionText(item.text), full: item.text }
    case 'tool': return { line: item.name, full: item.name }
    case 'skill': return { line: item.skill, full: item.skill }
    case 'aux': return { line: item.purpose, full: item.purpose }
    case 'compaction': {
      const line = `压缩了 ${String(item.replaced)} 条`
      return { line, full: line }
    }
    case 'turn-end': return { line: '这一轮没有留下别的记录', full: '这一轮没有留下别的记录' }
  }
}

function studioSessionDotClass({ item }: StudioSessionRow): string {
  switch (item.kind) {
    case 'user':
    case 'assistant': return item.kind
    case 'tool': return `tool${item.isError ? ' err' : ''}`
    case 'skill': return 'tool'
    case 'aux': return `tool${item.failure === undefined ? '' : ' err'}`
    case 'compaction':
    case 'turn-end': return 'internal'
  }
}

function StudioSessionNote({ note: { text, ms, tone, lyteboatOnly } }: { note: StudioSessionRowNote }) {
  return (
    <span className={`sd-${tone}${ms === undefined ? '' : ' mono'}${lyteboatOnly ? ' studio-session-badge' : ''}`} title={lyteboatOnly && ms === undefined ? text : undefined}>
      {text}{ms !== undefined && <> {(ms / 1000).toFixed(1)}s</>}
    </span>
  )
}

/** What a row's status cell says: a checkbox while turns are picked for a review, else the row's own notes, else the turn's review or automatic score. */
function StudioSessionRowStatus({ row: { item }, notes, score, review }: {
  row: StudioSessionRow
  notes: readonly StudioSessionRowNote[]
  score: StudioFlywheelTurnScore | undefined
  review: StudioSessionReviewControls | null
}) {
  const turn = review === null ? undefined : studioFlywheelReviewableTurnOf(item)
  if (review !== null && turn !== undefined && review.selecting) return <StudioSessionReviewCell badge={undefined} controls={review} turn={turn} />
  if (notes.length > 0) return <>{notes.map(note => <StudioSessionNote key={note.text} note={note} />)}</>
  const badge = studioFlywheelSessionRowBadge(turn === undefined ? undefined : review?.reviews.get(turn), score)
  if (badge?.kind === 'score') return <StudioFlywheelScoreBadge score={badge.score} />
  return review !== null && turn !== undefined ? <StudioSessionReviewCell badge={badge} controls={review} turn={turn} /> : null
}

/**
 * @param score - the turn's automatic score; its badge gives way to the row's own notes.
 * @param review - the session's reviews and how to start one; null for who may not see them.
 */
function StudioSessionRowLine({ row, notes, score, review }: {
  row: StudioSessionRow
  notes: readonly StudioSessionRowNote[]
  score: StudioFlywheelTurnScore | undefined
  review: StudioSessionReviewControls | null
}) {
  const { item } = row
  const { line, full } = studioSessionRowSummary(row)
  const mono = item.kind === 'tool' || item.kind === 'skill' || item.kind === 'aux'
  return (
    <>
      <span aria-hidden="true" className={`sd-dot ${studioSessionDotClass(row)}`} />
      <span className="sd-role">{studioSessionRoleLabel(row)}</span>
      <span className={`sd-sum${mono ? ' mono' : ''}${isStudioSessionMarker(item.kind) ? ' sd-sum-muted' : ''}`} title={full}>
        {(item.kind === 'user' || item.kind === 'assistant') && item.imported && <span className="sd-tag" title="来自外部历史，不是本会话里说的">外部历史</span>}
        {line}
      </span>
      <span className="sd-status"><StudioSessionRowStatus notes={notes} review={review} row={row} score={score} /></span>
      <span className="sd-time mono" title={new Date(item.time).toISOString()}>{studioSessionTimestampText(item.time)}</span>
    </>
  )
}

function StudioSessionTimelineRow({ row, index, open, linked, score, review, traceTemplate, onToggle, onOpenRecord }: {
  row: StudioSessionRow
  index: number
  open: boolean
  linked: boolean
  score: StudioFlywheelTurnScore | undefined
  review: StudioSessionReviewControls | null
  traceTemplate: string | undefined
  onToggle(): void
  onOpenRecord(): void
}) {
  const { kind } = row.item
  const notes = studioSessionRowNotes(row)
  // The status cell is one note wide; a row with lyteboat's own notes gives it the room they need.
  const rowClass = `sd-row${notes.some(note => note.lyteboatOnly) || notes.length > 1 ? ' studio-session-noted-row' : ''}`
  const extra = kind === 'skill' || kind === 'aux' || isStudioSessionMarker(kind) ? ' studio-session-extra-row' : ''
  const itemClass = `sd-item${isStudioSessionMarker(kind) ? ' sd-group' : ''}${open ? ' open' : ''}${linked ? ' deep-linked' : ''}${extra}`

  if (!studioSessionRowOpens(row)) {
    return (
      <li className={itemClass} data-timeline-index={index}>
        <div className={`${rowClass} studio-session-still-row`}><StudioSessionRowLine notes={notes} review={review} row={row} score={score} /></div>
      </li>
    )
  }
  const reviewTurn = review === null ? undefined : studioFlywheelReviewableTurnOf(row.item)
  const toggleOnKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onToggle()
  }
  return (
    <li className={itemClass} data-timeline-index={index}>
      <div aria-expanded={open} className={rowClass} onClick={onToggle} onKeyDown={toggleOnKey} role="button" tabIndex={0}>
        <StudioSessionRowLine notes={notes} review={review} row={row} score={score} />
        <ChevronRightIcon className={`sd-chev${open ? ' open' : ''}`} />
      </div>
      {open && (
        <div className="sd-detail">
          <StudioSessionRowDetail
            index={index}
            onOpenRecord={onOpenRecord}
            review={review !== null && reviewTurn !== undefined ? <StudioSessionReviewLines controls={review} turn={reviewTurn} /> : undefined}
            row={row}
            score={score}
            traceTemplate={traceTemplate}
          />
        </div>
      )}
    </li>
  )
}

/**
 * The timeline, mounted once its session's rows are here.
 * @param rows - the session's rows.
 * @param expanded - the indexes of the opened rows.
 * @param scores - the session's judged turns; empty when there are none to show.
 * @param review - the session's deep reviews and how to start one; null for who may not see them.
 * @param linkedTurn - the turn a link asked for; read as the timeline mounts.
 */
export function StudioSessionTimeline({ rows, expanded, scores, review, linkedTurn, traceTemplate, onToggle, onOpenRecord }: {
  rows: readonly StudioSessionRow[]
  expanded: ReadonlySet<number>
  scores: StudioFlywheelScoresByTurn
  review: StudioSessionReviewControls | null
  linkedTurn: number | undefined
  traceTemplate: string | undefined
  onToggle(index: number): void
  onOpenRecord(index: number): void
}) {
  const list = useRef<HTMLOListElement>(null)
  const [linkedIndex] = useState(() => linkedTurn === undefined ? -1 : studioSessionRowIndexOfTurn(rows, linkedTurn))

  useEffect(() => {
    if (linkedIndex < 0) return undefined
    const frame = window.requestAnimationFrame(() => {
      list.current?.querySelector(`[data-timeline-index="${String(linkedIndex)}"]`)?.scrollIntoView({ block: 'center' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [linkedIndex])

  return (
    <ol aria-label="会话时间线" className="sd-timeline" ref={list}>
      {rows.map((row, index) => (
        <Fragment key={row.item.seq}>
          {row.startsLaterTurn && <li aria-hidden="true" className="sd-turnsep" />}
          <StudioSessionTimelineRow
            index={index}
            linked={index === linkedIndex}
            onOpenRecord={() => onOpenRecord(index)}
            onToggle={() => onToggle(index)}
            open={expanded.has(index)}
            review={review}
            row={row}
            score={studioFlywheelScoreOfRow(scores, row.item)}
            traceTemplate={traceTemplate}
          />
        </Fragment>
      ))}
    </ol>
  )
}
