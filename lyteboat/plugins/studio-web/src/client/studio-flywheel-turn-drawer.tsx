/**
 * 单轮详情, the drawer of one turn: its question, its scores, its transcript,
 * and, for editors and admins, its review and its issue. A deep review's
 * judgment stands above the automatic scores, which fold under it. The footer
 * follows the turn's state: a judged turn that waits for a person is
 * confirmed or rejected, with the root cause the editor wrote; a decision is
 * taken back; a confirmed issue goes on to its eval case; a turn no review
 * judged gets one. The drawer reads its turn itself, so any page hosts it.
 * @module @lyteboat/studio-web/client/studio-flywheel-turn-drawer
 */

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { FlywheelConfirmState } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelIssue, StudioFlywheelTurnDetail } from '@lyteboat/contracts/studio-flywheel'
import { studioApi, studioErrorCode, studioErrorMessage, studioErrorReason } from './studio-api-client.ts'
import { useStudioReading } from './studio-call-state.ts'
import { useStudioAlert } from './studio-confirm-dialog.tsx'
import {
  STUDIO_FLYWHEEL_NEXT_TURN_LABELS, isStudioFlywheelIssueActionAllowed, studioFlywheelCategoryLabel, studioFlywheelIssueStatusLabel, studioFlywheelIssueStep,
} from './studio-flywheel-labels.ts'
import { studioFlywheelDecisionRefusalText } from './studio-flywheel-refusal-copy.ts'
import { STUDIO_FLYWHEEL_REVIEW_START_FAILED_TITLE, studioFlywheelReviewStartErrorText } from './studio-flywheel-review-start-copy.ts'
import { studioFlywheelWriteErrorText } from './studio-flywheel-run-progress.ts'
import { STUDIO_SCORING_MAX_SCORE, STUDIO_SCORING_VERDICT_LABELS, studioScoringTotalText } from './studio-flywheel-scoring.ts'
import {
  isStudioFlywheelTurnAnIssue, studioFlywheelAutoScoreRows, studioFlywheelIssueCategory, studioFlywheelIssueDecisionText, studioFlywheelReviewRows, studioFlywheelTranscriptQuotes,
  studioFlywheelTurnActions, studioFlywheelTurnSubtitle, type StudioFlywheelDimensionRow,
} from './studio-flywheel-turn-detail.ts'
import { isStudioFlywheelReviewAwaitingConfirm, studioFlywheelVerdictBadgeTone } from './studio-flywheel-turn-rows.ts'
import type { StudioFlywheelDrawerContext, StudioFlywheelTurnTarget } from './studio-flywheel-workspace.ts'
import { studioInsightTurnPath } from './studio-insight-format.ts'
import { StudioInsightLoadError, StudioInsightSectionHead } from './studio-insight-primitives.tsx'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

/** As long as the Studio accepts a root cause and a fix version. */
const ROOT_CAUSE_MAX_CHARS = 4000
const FIX_VERSION_MAX_CHARS = 64

type StudioFlywheelTurnEvaluation = NonNullable<StudioFlywheelTurnDetail['evaluation']>

function StudioFlywheelDimensionRows({ rows }: { rows: readonly StudioFlywheelDimensionRow[] }) {
  return (
    <div className="flywheel-dims">
      {rows.map(row => (
        <div className="flywheel-dim" key={row.key}>
          <div className="flywheel-dim-row">
            <span>{row.label}{row.note !== undefined && <em>{row.note}</em>}</span>
            <span className="flywheel-bar fixed">{row.ratio > 0 && <i className={row.low ? 'err' : undefined} style={{ width: `${String(row.ratio * 100)}%` }} />}</span>
            <span />
            <span className={`flywheel-dim-value ${row.low ? 'flywheel-err-text' : ''}`}>{row.scoreText}</span>
          </div>
          {row.reason !== '' && <div className="flywheel-dim-why">{row.reason}</div>}
        </div>
      ))}
    </div>
  )
}

/** @param showTotal - false under a deep review, whose fold already names the total. */
function StudioFlywheelAutoScore({ evaluation, showTotal = true }: { evaluation: StudioFlywheelTurnEvaluation | null; showTotal?: boolean }) {
  if (evaluation === null) return <div className="flywheel-col-empty flywheel-plain">没有自动评分</div>
  const rows = studioFlywheelAutoScoreRows(evaluation)
  const summary = evaluation.detail?.summary ?? ''
  return (
    <>
      {showTotal && (
        <div className="flywheel-score">
          <b>{studioScoringTotalText(evaluation.score)}</b><small>/ {STUDIO_SCORING_MAX_SCORE}</small>
        </div>
      )}
      {rows.length === 0 && summary !== '' && <div className="flywheel-note">{summary}</div>}
      {rows.length > 0 && <StudioFlywheelDimensionRows rows={rows} />}
    </>
  )
}

function StudioFlywheelDeepReview({ issue }: { issue: StudioFlywheelIssue }) {
  const { verdict, review, judgeError } = issue
  if (verdict === undefined) return <div className="flywheel-error">{judgeError?.message}</div>
  const category = studioFlywheelIssueCategory(issue)
  const headline = [category === undefined ? '' : studioFlywheelCategoryLabel(category), review?.summary ?? ''].filter(part => part !== '').join(' · ')
  const rows = review === undefined ? [] : studioFlywheelReviewRows(review)
  return (
    <>
      <div className="flywheel-score">
        <span className={`badge ${studioFlywheelVerdictBadgeTone(verdict)} flywheel-badge-plain`}>{STUDIO_SCORING_VERDICT_LABELS[verdict]}</span>
        {isStudioFlywheelReviewAwaitingConfirm({ verdict, confirmState: issue.confirmState }) && <span className="badge warn flywheel-badge-plain">待确认</span>}
        {headline !== '' && <span className="flywheel-note">{headline}</span>}
      </div>
      {judgeError !== undefined && <div className="flywheel-error">{judgeError.message}</div>}
      {rows.length > 0 && <StudioFlywheelDimensionRows rows={rows} />}
      {review !== undefined && (
        <div className="flywheel-kv flywheel-kv-narrow flywheel-kv-ruled">
          <span>用户后续反应</span>
          <span>{STUDIO_FLYWHEEL_NEXT_TURN_LABELS[review.nextTurnSignal]}</span>
        </div>
      )}
    </>
  )
}

function StudioFlywheelTurnTranscript({ detail }: { detail: StudioFlywheelTurnDetail }) {
  const quotes = studioFlywheelTranscriptQuotes(detail)
  if (quotes.length === 0) return <div className="flywheel-col-empty flywheel-plain">没有对话原文</div>
  return (
    <>
      {quotes.map(quote => (
        <div className="flywheel-quote" key={quote.key}>
          <span className="flywheel-quote-who">{quote.who}</span>
          {quote.text}
        </div>
      ))}
    </>
  )
}

function StudioFlywheelIssueProgress({ issue }: { issue: StudioFlywheelIssue }) {
  const reached = studioFlywheelIssueStep(issue.status)
  return (
    <span aria-hidden="true" className="flywheel-progress">
      {[0, 1, 2, 3, 4].map(step => <i className={step < reached ? 'done' : step === reached ? 'current' : undefined} key={step} />)}
    </span>
  )
}

/**
 * @param rootCause - the root cause as typed; the drawer holds it, because confirming and rejecting send it too.
 * @param onSaveRootCause - writes the typed root cause of an issue a person already decided about; undefined while there is nothing to save.
 * @param onMarkFixed - marks the issue fixed in a version.
 */
function StudioFlywheelIssueSection({ issue, busy, rootCause, onRootCause, onSaveRootCause, onMarkFixed }: {
  issue: StudioFlywheelIssue
  busy: boolean
  rootCause: string
  onRootCause(text: string): void
  onSaveRootCause: (() => void) | undefined
  onMarkFixed(fixVersion: string): void
}) {
  const [fixVersion, setFixVersion] = useState(issue.fixVersion ?? '')
  const storedFixVersion = issue.fixVersion ?? ''
  useEffect(() => setFixVersion(storedFixVersion), [storedFixVersion])
  const fixable = isStudioFlywheelIssueActionAllowed('fix', issue.status)
  const decision = studioFlywheelIssueDecisionText(issue)

  return (
    <section className="flywheel-dsection">
      <StudioInsightSectionHead title="问题" />
      <div className="flywheel-kv flywheel-kv-narrow">
        <span>状态</span>
        <span className="flywheel-kv-value">
          <span className="badge">{studioFlywheelIssueStatusLabel(issue.status)}</span>
          <StudioFlywheelIssueProgress issue={issue} />
          {decision !== '' && <span className="flywheel-sub flywheel-small">{decision}</span>}
        </span>
      </div>
      <div className="flywheel-kv flywheel-kv-narrow">
        <span>问题类型</span>
        <span className="flywheel-kv-value">
          {studioFlywheelCategoryLabel(studioFlywheelIssueCategory(issue))}
          {issue.skill !== undefined && <span className="flywheel-mono flywheel-sub flywheel-small">{issue.skill}</span>}
        </span>
      </div>
      <div className="flywheel-kv flywheel-kv-narrow studio-flywheel-kv-cause">
        <span>根因</span>
        <span className="flywheel-kv-value">
          <textarea aria-label="根因" className="flywheel-textarea" maxLength={ROOT_CAUSE_MAX_CHARS} onChange={event => onRootCause(event.target.value)} placeholder="为什么出错，由人填写" value={rootCause} />
          {onSaveRootCause !== undefined && <button className="btn" disabled={busy} onClick={onSaveRootCause} type="button">保存</button>}
        </span>
      </div>
      <div className="flywheel-kv flywheel-kv-narrow flywheel-kv-tall">
        <span>修复版本</span>
        <span className="flywheel-kv-value">
          <input
            aria-label="修复版本"
            className="flywheel-input flywheel-mono"
            disabled={!fixable}
            maxLength={FIX_VERSION_MAX_CHARS}
            onChange={event => setFixVersion(event.target.value)}
            placeholder={fixable ? '如 v1.4.2' : undefined}
            style={{ width: 128, fontSize: 12 }}
            value={fixVersion}
          />
          {fixable && <button className="btn" disabled={busy || fixVersion.trim() === ''} onClick={() => onMarkFixed(fixVersion.trim())} type="button">标记已修复</button>}
        </span>
      </div>
    </section>
  )
}

function StudioFlywheelTurnSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flywheel-dsection">
      <StudioInsightSectionHead title={title} />
      <div style={{ marginTop: 12 }}>{children}</div>
    </section>
  )
}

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
  const { agentId, editable, openDrawer, onReviewCreated, reloadWorkspace } = context
  const { sessionId, turn, issueId } = target
  const navigate = useNavigate()
  const alert = useStudioAlert()
  const [busy, setBusy] = useState(false)
  const [rootCause, setRootCause] = useState('')
  const reading = useStudioReading(useCallback(() => studioApi.flywheelTurn(agentId, { sessionId, turn, ...issueId === undefined ? {} : { issueId } }), [agentId, sessionId, turn, issueId]))
  const { reload } = reading
  const detail = reading.answer
  const evaluation = detail?.evaluation ?? null
  const issue = editable ? detail?.issue ?? null : null
  const storedRootCause = issue?.rootCause ?? ''
  useEffect(() => setRootCause(storedRootCause), [storedRootCause])
  const typedRootCause = rootCause.trim()

  /** Run a write; on success read the turn and the page again, on a refusal say why. */
  async function write(failTitle: string, action: () => Promise<unknown>, textOf: (code: ReturnType<typeof studioErrorCode>, message: string, reason?: string) => string = studioFlywheelWriteErrorText): Promise<void> {
    setBusy(true)
    try {
      await action()
      void reload()
      reloadWorkspace()
    } catch (error: unknown) {
      await alert({ title: failTitle, message: textOf(studioErrorCode(error), studioErrorMessage(error), studioErrorReason(error)), tone: 'danger' })
      // A conflict means the turn went on since the drawer read it: show it, and the page's row, as they stand now.
      if (studioErrorCode(error) === 'conflict') {
        void reload()
        reloadWorkspace()
      }
    } finally {
      setBusy(false)
    }
  }

  /** A decision carries the root cause when the editor changed it; taking a decision back leaves it alone. */
  function decide(issueToDecide: StudioFlywheelIssue, state: FlywheelConfirmState): void {
    const withRootCause = state !== 'pending' && typedRootCause !== storedRootCause
    void write(
      '提交失败',
      () => studioApi.confirmFlywheelIssue(issueToDecide.id, { agentId, state, ...withRootCause ? { rootCause: typedRootCause } : {} }),
      (code, message) => studioFlywheelDecisionRefusalText(state, code, message),
    )
  }

  function startReview(): void {
    void write(STUDIO_FLYWHEEL_REVIEW_START_FAILED_TITLE, async () => {
      const { reviewId } = await studioApi.createFlywheelReview({ agentId, turns: [{ sessionId, turn }] })
      onReviewCreated(reviewId)
    }, studioFlywheelReviewStartErrorText)
  }

  function footerOf(shown: StudioFlywheelTurnDetail): ReactNode {
    const actions = studioFlywheelTurnActions({ evaluation: shown.evaluation, issue }, editable)
    return (
      <>
        <span style={{ display: 'flex', gap: 8 }}>
          {!shown.sessionMissing && <button className="btn" onClick={() => void navigate(studioInsightTurnPath(agentId, sessionId, turn))} type="button">在会话中查看</button>}
          {issue !== null && actions.includes('reject') && <button className="btn" disabled={busy} onClick={() => decide(issue, 'rejected')} type="button">驳回</button>}
          {issue !== null && actions.includes('unconfirm') && <button className="btn" disabled={busy} onClick={() => decide(issue, 'pending')} type="button">撤销确认</button>}
        </span>
        <span style={{ display: 'flex', gap: 8 }}>
          {issue !== null && actions.includes('confirm') && <button className="btn btn-accent" disabled={busy} onClick={() => decide(issue, 'confirmed')} type="button">确认是问题</button>}
          {issue !== null && actions.includes('unreject') && <button className="btn" disabled={busy} onClick={() => decide(issue, 'pending')} type="button">撤销驳回</button>}
          {issue !== null && actions.includes('case') && <button className="btn btn-accent" onClick={() => openDrawer({ kind: 'case', issueIds: [issue.id] })} type="button">转评测用例</button>}
          {actions.includes('review') && <button className="btn btn-accent" disabled={busy} onClick={startReview} type="button">深度评审</button>}
        </span>
      </>
    )
  }

  const reviewed = issue !== null && (issue.verdict !== undefined || issue.judgeError !== undefined)
  const subtitle = studioFlywheelTurnSubtitle(target, evaluation !== null, issue)
  const rootCauseUnsaved = issue !== null && issue.confirmState !== 'pending' && typedRootCause !== storedRootCause
  return (
    <StudioSideDrawer
      footer={detail === null ? undefined : footerOf(detail)}
      onClose={onClose}
      {...subtitle === null ? {} : { subtitle: <span className="flywheel-meta">{subtitle}</span> }}
      title="单轮详情"
      width={640}
      {...onBack === undefined ? {} : { onBack, backLabel: '返回' }}
    >
      {reading.error !== null && <StudioInsightLoadError error={reading.error} onRetry={() => void reload()} />}
      {detail !== null && (
        <div className="flywheel-turn">
          <div className="flywheel-flabel flywheel-flabel-first">用户提问</div>
          <p className="flywheel-paragraph" style={{ margin: '4px 0 0' }}>{detail.question ?? issue?.questionExcerpt ?? '—'}</p>
          {issue !== null && reviewed
            ? (
                <StudioFlywheelTurnSection title="深度评审">
                  <StudioFlywheelDeepReview issue={issue} />
                  {evaluation !== null && (
                    <details className="flywheel-fold">
                      <summary>自动评分 {studioScoringTotalText(evaluation.score)}</summary>
                      <StudioFlywheelAutoScore evaluation={evaluation} showTotal={false} />
                    </details>
                  )}
                </StudioFlywheelTurnSection>
              )
            : <StudioFlywheelTurnSection title="自动评分"><StudioFlywheelAutoScore evaluation={evaluation} /></StudioFlywheelTurnSection>}
          <section className="flywheel-dsection">
            <StudioInsightSectionHead title="对话原文" />
            <StudioFlywheelTurnTranscript detail={detail} />
          </section>
          {issue !== null && isStudioFlywheelTurnAnIssue(issue) && (
            <StudioFlywheelIssueSection
              busy={busy}
              issue={issue}
              onMarkFixed={fixVersion => void write('标记已修复失败', () => studioApi.fixFlywheelIssues({ agentId, issueIds: [issue.id], fixVersion }))}
              onRootCause={setRootCause}
              onSaveRootCause={rootCauseUnsaved ? () => decide(issue, issue.confirmState) : undefined}
              rootCause={rootCause}
            />
          )}
        </div>
      )}
    </StudioSideDrawer>
  )
}
