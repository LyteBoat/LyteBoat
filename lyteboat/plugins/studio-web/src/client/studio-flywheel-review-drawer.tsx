/**
 * The drawer of one deep review: its figures, the filters, and its turns. A
 * row opens the turn in place, with a way back. It reads again while the
 * review runs and a scoring process serves the agent.
 * @module @lyteboat/studio-web/client/studio-flywheel-review-drawer
 */

import { useCallback, useState } from 'react'
import type { FlywheelConfirmState, FlywheelFailureCategory, FlywheelVerdict } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelIssue, StudioFlywheelReviewDetail } from '@lyteboat/contracts/studio-flywheel'
import { studioApi } from './studio-api-client.ts'
import { useStudioPolling, useStudioReading } from './studio-call-state.ts'
import { studioFlywheelIssueCategory } from './studio-flywheel-issue-groups.ts'
import {
  STUDIO_FLYWHEEL_CATEGORY_LABELS,
  STUDIO_FLYWHEEL_CONFIRM_NOT_NEEDED_LABEL,
  STUDIO_FLYWHEEL_CONFIRM_STATE_LABELS,
  STUDIO_FLYWHEEL_REVIEW_STATUS_LABELS,
  STUDIO_FLYWHEEL_REVIEW_VERDICT_LABELS,
  STUDIO_FLYWHEEL_REVIEW_VERDICTS,
  studioFlywheelCategoryLabel,
} from './studio-flywheel-labels.ts'
import { StudioFlywheelFigure, StudioFlywheelVerdictBadge, studioFlywheelCountText } from './studio-flywheel-review-primitives.tsx'
import { studioScoringTotalText } from './studio-flywheel-scoring.ts'
import type { StudioFlywheelDrawerContext } from './studio-flywheel-workspace.ts'
import { StudioInsightLoadError } from './studio-insight-primitives.tsx'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

const REVIEW_DETAIL_POLL_MS = 3000

/**
 * What the four selects hold; an empty text lists all. `unjudged` is the
 * turns the review has not judged, could not judge, or skipped; `not_needed`
 * the turns judged good that no person decided about.
 */
interface StudioFlywheelReviewTurnsFilter {
  verdict: FlywheelVerdict | 'unjudged' | ''
  category: FlywheelFailureCategory | ''
  skill: string
  confirm: FlywheelConfirmState | 'not_needed' | ''
}

const EVERY_TURN: StudioFlywheelReviewTurnsFilter = { verdict: '', category: '', skill: '', confirm: '' }
const CATEGORIES = Object.keys(STUDIO_FLYWHEEL_CATEGORY_LABELS) as FlywheelFailureCategory[]
const CONFIRM_FILTERS: readonly { value: FlywheelConfirmState | 'not_needed'; label: string }[] = [
  ...(Object.keys(STUDIO_FLYWHEEL_CONFIRM_STATE_LABELS) as FlywheelConfirmState[]).map(state => ({ value: state, label: STUDIO_FLYWHEEL_CONFIRM_STATE_LABELS[state] })),
  { value: 'not_needed', label: STUDIO_FLYWHEEL_CONFIRM_NOT_NEEDED_LABEL },
]

/** Whether a turn's verdict is one a person confirms or rejects. */
function isStudioFlywheelTurnAnIssue({ verdict }: StudioFlywheelIssue): boolean {
  return verdict !== undefined && verdict !== 'good'
}

function StudioFlywheelReviewTurnState({ turn }: { turn: StudioFlywheelIssue }) {
  if (turn.confirmState !== 'pending') return <span className="flywheel-sub">{STUDIO_FLYWHEEL_CONFIRM_STATE_LABELS[turn.confirmState]}</span>
  if (!isStudioFlywheelTurnAnIssue(turn)) return <span className="flywheel-sub">{turn.verdict === 'good' ? STUDIO_FLYWHEEL_CONFIRM_NOT_NEEDED_LABEL : '—'}</span>
  return <span className="badge warn flywheel-badge-plain">{STUDIO_FLYWHEEL_CONFIRM_STATE_LABELS.pending}</span>
}

function StudioFlywheelReviewFigures({ review: { summary } }: { review: StudioFlywheelReviewDetail['review'] }) {
  return (
    <div className="flywheel-metrics" style={{ gridTemplateColumns: 'repeat(6, minmax(0, 1fr)) minmax(0, 1.6fr)', gap: 16 }}>
      <StudioFlywheelFigure label="已评" note={`/ ${studioFlywheelCountText(summary.turns)}`} value={studioFlywheelCountText(summary.judged)} />
      {STUDIO_FLYWHEEL_REVIEW_VERDICTS.map((verdict) => {
        const count = verdict === 'unjudged' ? summary.turns - summary.judged : summary.verdicts[verdict]
        return <StudioFlywheelFigure error={verdict === 'bad' && count > 0} key={verdict} label={STUDIO_FLYWHEEL_REVIEW_VERDICT_LABELS[verdict]} value={studioFlywheelCountText(count)} />
      })}
      <StudioFlywheelFigure label="Token" value={studioFlywheelCountText(summary.usedTokens)} />
    </div>
  )
}

function StudioFlywheelReviewFilters({ detail, filter, onChange }: {
  detail: StudioFlywheelReviewDetail
  filter: StudioFlywheelReviewTurnsFilter
  onChange(next: StudioFlywheelReviewTurnsFilter): void
}) {
  const categories = detail.categories.length > 0 ? detail.categories.map(entry => entry.category) : CATEGORIES
  return (
    <div className="flywheel-filter" style={{ marginTop: 12 }}>
      <select
        aria-label="判定"
        className="flywheel-select"
        onChange={event => onChange({ ...filter, verdict: STUDIO_FLYWHEEL_REVIEW_VERDICTS.find(verdict => verdict === event.target.value) ?? '' })}
        value={filter.verdict}
      >
        <option value="">判定：全部</option>
        {STUDIO_FLYWHEEL_REVIEW_VERDICTS.map(verdict => <option key={verdict} value={verdict}>{STUDIO_FLYWHEEL_REVIEW_VERDICT_LABELS[verdict]}</option>)}
      </select>
      <select
        aria-label="问题类型"
        className="flywheel-select"
        onChange={event => onChange({ ...filter, category: CATEGORIES.find(category => category === event.target.value) ?? '' })}
        value={filter.category}
      >
        <option value="">问题类型：全部</option>
        {categories.map(category => <option key={category} value={category}>{studioFlywheelCategoryLabel(category)}</option>)}
      </select>
      <select aria-label="技能" className="flywheel-select" onChange={event => onChange({ ...filter, skill: event.target.value })} value={filter.skill}>
        <option value="">技能：全部</option>
        {detail.skills.map(skill => <option key={skill} value={skill}>{skill}</option>)}
      </select>
      <select
        aria-label="确认"
        className="flywheel-select"
        onChange={event => onChange({ ...filter, confirm: CONFIRM_FILTERS.find(option => option.value === event.target.value)?.value ?? '' })}
        value={filter.confirm}
      >
        <option value="">确认：全部</option>
        {CONFIRM_FILTERS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
      </select>
    </div>
  )
}

function StudioFlywheelReviewTurnsTable({ turns, onOpen }: { turns: readonly StudioFlywheelIssue[]; onOpen(turn: StudioFlywheelIssue): void }) {
  return (
    <table className="flywheel-table">
      <thead>
        <tr>
          <th style={{ width: 248 }}>提问</th>
          <th style={{ width: 48 }}>判定</th>
          <th className="num" style={{ width: 40 }}>总分</th>
          <th style={{ width: 120, paddingLeft: 12 }}>问题类型</th>
          <th style={{ width: 112 }}>技能</th>
          <th style={{ width: 64 }}>确认</th>
        </tr>
      </thead>
      <tbody>
        {turns.map(turn => (
          <tr className="clickable" key={turn.id} onClick={() => onOpen(turn)}>
            <td>{turn.questionExcerpt ?? '—'}</td>
            <td><StudioFlywheelVerdictBadge verdict={turn.verdict} /></td>
            <td className="num">{turn.score === undefined ? <span className="flywheel-sub">—</span> : studioScoringTotalText(turn.score)}</td>
            <td style={{ paddingLeft: 12, whiteSpace: 'nowrap' }}>{isStudioFlywheelTurnAnIssue(turn) ? studioFlywheelCategoryLabel(studioFlywheelIssueCategory(turn)) : '—'}</td>
            <td>{turn.skill === undefined ? <span className="flywheel-sub">—</span> : <span className="flywheel-mono flywheel-small">{turn.skill}</span>}</td>
            <td><StudioFlywheelReviewTurnState turn={turn} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** @param reviewId - the review to show. */
export function StudioFlywheelReviewDrawer({ context, reviewId, onClose }: { context: StudioFlywheelDrawerContext; reviewId: string; onClose(): void }) {
  const { agentId, openDrawer } = context
  const [filter, setFilter] = useState(EVERY_TURN)
  const { verdict, category, skill, confirm } = filter
  // The drawer has no workspace, so it learns with each reading whether a scoring process still serves the agent.
  const review = useStudioReading(useCallback(async () => {
    const [detail, { agents }] = await Promise.all([studioApi.flywheelReview(agentId, reviewId), studioApi.flywheelAgents()])
    return { detail, served: agents.find(agent => agent.agentId === agentId)?.served ?? false }
  }, [agentId, reviewId]))
  const turns = useStudioReading(useCallback(() => studioApi.flywheelReviewTurns(agentId, reviewId, {
    ...verdict === '' ? {} : { verdict },
    ...category === '' ? {} : { category },
    ...skill === '' ? {} : { skill },
    ...confirm === '' ? {} : { confirm },
  }), [agentId, reviewId, verdict, category, skill, confirm]))
  const detail = review.answer?.detail ?? null
  const running = detail?.review.status === 'running'
  const reloadReview = review.reload
  const reloadTurns = turns.reload
  const reloadBoth = useCallback(async () => { await Promise.all([reloadReview(), reloadTurns()]) }, [reloadReview, reloadTurns])

  useStudioPolling(running && review.answer?.served === true, reloadBoth, REVIEW_DETAIL_POLL_MS)

  const rows = turns.answer?.turns ?? []
  const subtitle = detail === null
    ? undefined
    : <span className="flywheel-meta">{detail.review.scope.day === undefined ? '' : `${detail.review.scope.day} · `}{STUDIO_FLYWHEEL_REVIEW_STATUS_LABELS[detail.review.status]}</span>

  return (
    <StudioSideDrawer onClose={onClose} subtitle={subtitle} title={detail?.review.name ?? '深度评审'} width={880}>
      {review.error !== null && <StudioInsightLoadError error={review.error} onRetry={() => void reloadReview()} />}
      {detail !== null && (
        <>
          <StudioFlywheelReviewFigures review={detail.review} />
          <StudioFlywheelReviewFilters detail={detail} filter={filter} onChange={setFilter} />
        </>
      )}
      {turns.error !== null && <StudioInsightLoadError error={turns.error} onRetry={() => void reloadTurns()} />}
      {turns.answer !== null && rows.length === 0 && <div className="flywheel-empty">{running ? '评审进行中' : '没有符合条件的轮次'}</div>}
      {rows.length > 0 && (
        <StudioFlywheelReviewTurnsTable
          onOpen={turn => openDrawer({ kind: 'turn', target: { sessionId: turn.sessionId, turn: turn.turn, issueId: turn.id, reviewTurn: true }, returnTo: { kind: 'review', reviewId } })}
          turns={rows}
        />
      )}
    </StudioSideDrawer>
  )
}
