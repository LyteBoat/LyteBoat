/**
 * 深度评审, the 飞轮 page's second tab: the agent's deep reviews, for editors
 * and admins, each with its verdict counts. The list reads again while a
 * review runs and a scoring process serves the agent, and the page reads
 * again when the last one ends, since a finished review adds issues.
 * @module @lyteboat/studio-web/client/studio-flywheel-reviews-tab
 */

import { useEffect, useMemo, useRef } from 'react'
import type { StudioFlywheelReview } from '@lyteboat/contracts/studio-flywheel'
import { studioApi, studioErrorCode, studioErrorMessage } from './studio-api-client.ts'
import { useStudioPolling } from './studio-call-state.ts'
import { useStudioAlert, useStudioConfirm } from './studio-confirm-dialog.tsx'
import { STUDIO_FLYWHEEL_REVIEW_STATUS_LABELS, STUDIO_FLYWHEEL_REVIEW_VERDICT_LABELS, STUDIO_FLYWHEEL_REVIEW_VERDICTS, studioFlywheelTimeText } from './studio-flywheel-labels.ts'
import { studioFlywheelRefusalText } from './studio-flywheel-refusal-copy.ts'
import { studioFlywheelCountText } from './studio-flywheel-review-primitives.tsx'
import type { StudioFlywheelWorkspace } from './studio-flywheel-workspace.ts'
import { StudioInsightLoadError, StudioInsightSectionHead } from './studio-insight-primitives.tsx'
import { useStudioInsightReading } from './studio-insight-reading.ts'
import { StudioOverflowMenu } from './studio-overflow-menu.tsx'

const REVIEW_POLL_MS = 3000

/** A review's turns by verdict, with the turns it has not judged, could not judge, or skipped. */
function studioFlywheelReviewVerdictCount({ summary }: StudioFlywheelReview, verdict: typeof STUDIO_FLYWHEEL_REVIEW_VERDICTS[number]): number {
  return verdict === 'unjudged' ? summary.turns - summary.judged : summary.verdicts[verdict]
}

function StudioFlywheelReviewRow({ review, onOpen, onCancel, onRemove }: { review: StudioFlywheelReview; onOpen(): void; onCancel(): void; onRemove(): void }) {
  return (
    <tr className="clickable" onClick={onOpen}>
      <td>{review.name}</td>
      <td className="flywheel-mono flywheel-small">{review.scope.day ?? '—'}</td>
      <td><span className="badge">{STUDIO_FLYWHEEL_REVIEW_STATUS_LABELS[review.status]}</span></td>
      <td className="num">{studioFlywheelCountText(review.summary.judged)} / {studioFlywheelCountText(review.summary.turns)}</td>
      {STUDIO_FLYWHEEL_REVIEW_VERDICTS.map((verdict) => {
        const count = studioFlywheelReviewVerdictCount(review, verdict)
        const tone = verdict === 'bad' && count > 0 ? 'flywheel-err-text' : count === 0 ? 'flywheel-sub' : ''
        return <td className={`num ${tone}`} key={verdict}>{studioFlywheelCountText(count)}</td>
      })}
      <td className="flywheel-mono flywheel-small" style={{ paddingLeft: 24 }}>{studioFlywheelTimeText(review.createdAt)}</td>
      <td className="act" onClick={event => event.stopPropagation()}>
        <StudioOverflowMenu
          items={[review.status === 'running' ? { key: 'cancel', label: '取消评审', onSelect: onCancel } : { key: 'delete', label: '删除', onSelect: onRemove }]}
        />
      </td>
    </tr>
  )
}

/** The tab's content. */
export function StudioFlywheelReviewsTab({ workspace }: { workspace: StudioFlywheelWorkspace }) {
  const { agentId, refreshKey, reloadWorkspace, openDrawer } = workspace
  const alert = useStudioAlert()
  const confirm = useStudioConfirm()
  const reviews = useStudioInsightReading(useMemo(() => () => studioApi.flywheelReviews(agentId), [agentId]), refreshKey)
  const { reload } = reviews
  const list = reviews.answer?.reviews ?? []
  const anyRunning = list.some(review => review.status === 'running')
  const wasRunning = useRef(false)

  useStudioPolling(anyRunning && workspace.status.served, reload, REVIEW_POLL_MS)

  useEffect(() => {
    // A review that ended left issues to confirm; the header's count follows.
    if (!anyRunning && wasRunning.current) reloadWorkspace()
    wasRunning.current = anyRunning
  }, [anyRunning, reloadWorkspace])

  async function remove(review: StudioFlywheelReview): Promise<void> {
    const confirmed = await confirm({
      title: '删除深度评审',
      message: `删除「${review.name}」和它的全部轮次结果，删除后不能恢复。已经确认的问题保留，待确认的一起删除。`,
      tone: 'danger',
      confirmLabel: '删除',
    })
    if (!confirmed) return
    try {
      await studioApi.deleteFlywheelReview(agentId, review.id)
      reloadWorkspace()
    } catch (error: unknown) {
      await alert({ title: '删除失败', message: studioFlywheelRefusalText('reviewDelete', studioErrorCode(error), studioErrorMessage(error)), tone: 'danger' })
      void reload()
    }
  }

  async function cancel(review: StudioFlywheelReview): Promise<void> {
    try {
      await studioApi.cancelFlywheelReview(agentId, review.id)
    } catch (error: unknown) {
      await alert({ title: '取消失败', message: studioFlywheelRefusalText('reviewCancel', studioErrorCode(error), studioErrorMessage(error)), tone: 'danger' })
    }
    void reload()
  }

  return (
    <section className="flywheel-section">
      <StudioInsightSectionHead count={reviews.answer === null ? undefined : `${String(list.length)} 次`} title="深度评审">
        {workspace.editable && (
          <button className="btn btn-accent" onClick={() => openDrawer({ kind: 'newReview', day: workspace.range.toDay })} type="button">发起评审</button>
        )}
      </StudioInsightSectionHead>
      {reviews.error !== null && <StudioInsightLoadError error={reviews.error} onRetry={() => void reload()} />}
      {reviews.answer !== null && list.length === 0 && <div className="flywheel-empty">还没有深度评审</div>}
      {list.length > 0 && (
        <table className="flywheel-table">
          <thead>
            <tr>
              <th>名称</th>
              <th>时间段</th>
              <th>状态</th>
              <th className="num">评审轮次</th>
              {STUDIO_FLYWHEEL_REVIEW_VERDICTS.map(verdict => <th className="num" key={verdict}>{STUDIO_FLYWHEEL_REVIEW_VERDICT_LABELS[verdict]}</th>)}
              <th style={{ paddingLeft: 24 }}>发起时间</th>
              <th aria-label="操作" style={{ width: 28 }} />
            </tr>
          </thead>
          <tbody>
            {list.map(review => (
              <StudioFlywheelReviewRow
                key={review.id}
                onCancel={() => void cancel(review)}
                onOpen={() => openDrawer({ kind: 'review', reviewId: review.id })}
                onRemove={() => void remove(review)}
                review={review}
              />
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
