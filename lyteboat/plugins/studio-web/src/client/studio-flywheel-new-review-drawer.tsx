/**
 * 发起评审, the drawer that starts a deep review of the turns of one day that
 * a condition matches, in two steps: pick the day and the condition, then
 * look at the turns the review would take and start. The second step lists
 * exactly those turns, as the Studio chooses them: the lowest-scored up to
 * the limit, without the turns a person already decided about. The drawer
 * has no workspace, so it reads the day's statistics itself, and the scoring
 * state for the most turns the deployment lets one review take.
 * @module @lyteboat/studio-web/client/studio-flywheel-new-review-drawer
 */

import { useCallback, useState } from 'react'
import type { StudioFlywheelTurnList } from '@lyteboat/contracts/studio-flywheel'
import { studioApi, studioErrorCode, studioErrorMessage, studioErrorReason } from './studio-api-client.ts'
import { useStudioReading } from './studio-call-state.ts'
import { useStudioAlert } from './studio-confirm-dialog.tsx'
import { studioFlywheelShortId } from './studio-flywheel-labels.ts'
import { studioFlywheelRefusalText } from './studio-flywheel-refusal-copy.ts'
import {
  STUDIO_FLYWHEEL_REVIEW_DEFAULT_TURNS,
  STUDIO_FLYWHEEL_REVIEW_MAX_TURNS,
  STUDIO_FLYWHEEL_REVIEW_SLICES,
  isStudioFlywheelReviewDay,
  isStudioFlywheelReviewModel,
  studioFlywheelReviewDefaultName,
  studioFlywheelReviewRequestOf,
  studioFlywheelReviewSliceOf,
  studioFlywheelReviewTurnLimit,
  type StudioFlywheelReviewSlice,
} from './studio-flywheel-review-slices.ts'
import { STUDIO_FLYWHEEL_LOW_TURN_BELOW, studioScoringTotalText } from './studio-flywheel-scoring.ts'
import type { StudioFlywheelDrawerContext } from './studio-flywheel-workspace.ts'
import { StudioInsightLoadError, StudioInsightSectionHead } from './studio-insight-primitives.tsx'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

function StudioFlywheelNewReviewPick({ agentId, day, limit, maxTurns, slice, onDay, onLimit, onSlice }: {
  agentId: string
  day: string
  limit: number
  maxTurns: number
  slice: StudioFlywheelReviewSlice
  onDay(day: string): void
  onLimit(limit: number): void
  onSlice(slice: StudioFlywheelReviewSlice): void
}) {
  const validDay = isStudioFlywheelReviewDay(day)
  const alignment = useStudioReading(useCallback(
    async () => validDay ? await studioApi.flywheelAlignment(agentId, { fromDay: day, toDay: day }) : null,
    [agentId, day, validDay],
  ))
  // The statistics of the day typed before stay until the new ones arrive; their counts are not this day's.
  const counted = validDay && alignment.answer !== null && alignment.answer.fromDay === day ? alignment.answer : null
  return (
    <>
      <div className="flywheel-fgrid">
        <label className="flywheel-field">
          <span>日期</span>
          <input
            aria-invalid={!validDay}
            className="flywheel-input flywheel-mono"
            inputMode="numeric"
            onChange={event => onDay(event.target.value.trim())}
            placeholder="2026-12-21"
            style={{ fontSize: 12 }}
            type="text"
            value={day}
          />
          {!validDay && <span className="flywheel-field-error">日期写成 2026-12-21 这样</span>}
        </label>
        <label className="flywheel-field">
          <span>最多评审轮次</span>
          <input
            className="flywheel-input flywheel-mono"
            max={maxTurns}
            min={1}
            onChange={event => onLimit(studioFlywheelReviewTurnLimit(event.target.value, maxTurns))}
            style={{ fontSize: 12, minWidth: 0 }}
            type="number"
            value={limit}
          />
        </label>
      </div>
      <div className="flywheel-flabel" style={{ marginTop: 16 }}><span>筛选条件</span></div>
      {validDay && alignment.error !== null && <StudioInsightLoadError error={alignment.error} onRetry={() => void alignment.reload()} />}
      <div className="flywheel-radios" role="radiogroup">
        {STUDIO_FLYWHEEL_REVIEW_SLICES.map((candidate) => {
          const count = counted === null ? null : candidate.count(counted)
          return (
            <label className={`flywheel-radio ${candidate.key === slice.key ? 'selected' : ''} ${count === 0 ? 'dim' : ''}`} key={candidate.key}>
              <input checked={candidate.key === slice.key} name="flywheel-review-slice" onChange={() => onSlice(candidate)} type="radio" />
              <span>{candidate.label}</span>
              <b>{count === null ? '—' : `${String(count)} 轮`}</b>
            </label>
          )
        })}
      </div>
    </>
  )
}

function StudioFlywheelNewReviewConfirm({ day, slice, preview, name, judgeModel, onName, onJudgeModel }: {
  day: string
  slice: StudioFlywheelReviewSlice
  /** The turns the review would take, in its order. */
  preview: StudioFlywheelTurnList
  name: string
  judgeModel: string
  onName(name: string): void
  onJudgeModel(model: string): void
}) {
  const hits = preview.total
  const validModel = isStudioFlywheelReviewModel(judgeModel)
  return (
    <>
      <div className="flywheel-kv"><span>日期</span><span className="flywheel-mono flywheel-small">{day}</span></div>
      <div className="flywheel-kv"><span>筛选条件</span><span>{slice.label}</span></div>
      <section className="flywheel-dsection">
        <StudioInsightSectionHead count={`${String(hits)} 轮`} title="命中" />
        <p className="flywheel-note">按分数从低到高取，已有人工结论的轮次不进评审。</p>
        {hits === 0 && <div className="flywheel-empty">这一天这个条件没有可评审的轮次</div>}
        {preview.rows.map(row => (
          <div className="flywheel-sample no-check" key={row.evaluationId} style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
            <span className="flywheel-sample-main">
              <span className="flywheel-cell-name">{row.question ?? '—'}</span>
              <span className="flywheel-cell-id">{studioFlywheelShortId(row.sessionId)} · 第 {row.turn} 轮</span>
            </span>
            <span className={`flywheel-sample-score ${row.score !== null && row.score < STUDIO_FLYWHEEL_LOW_TURN_BELOW ? 'err' : ''}`}>{row.score === null ? '' : studioScoringTotalText(row.score)}</span>
          </div>
        ))}
      </section>
      <section className="flywheel-dsection">
        <label className="flywheel-field">
          <span>任务名称</span>
          <input className="flywheel-input" maxLength={255} onChange={event => onName(event.target.value)} placeholder={studioFlywheelReviewDefaultName(day, slice)} value={name} />
        </label>
        <label className="flywheel-field" style={{ marginTop: 16 }}>
          <span>评审模型</span>
          <input aria-invalid={!validModel} className="flywheel-input" onChange={event => onJudgeModel(event.target.value)} placeholder="智能体主模型" value={judgeModel} />
          {!validModel && <span className="flywheel-field-error">模型写成 provider/model 这样</span>}
        </label>
      </section>
    </>
  )
}

/** @param day - the day the drawer opens on, in the agent's time zone. */
export function StudioFlywheelNewReviewDrawer({ context, day: openingDay, onClose }: { context: StudioFlywheelDrawerContext; day: string; onClose(): void }) {
  const { agentId } = context
  const alert = useStudioAlert()
  const [day, setDay] = useState(openingDay)
  const [typedLimit, setLimit] = useState(STUDIO_FLYWHEEL_REVIEW_DEFAULT_TURNS)
  // The limit is the deployment's, whatever the day; until it is read, no review takes more than the most any deployment allows.
  const status = useStudioReading(useCallback(() => studioApi.flywheelStatus(agentId, openingDay), [agentId, openingDay]))
  const maxTurns = status.answer?.reviewMaxTurns ?? STUDIO_FLYWHEEL_REVIEW_MAX_TURNS
  const limit = Math.min(typedLimit, maxTurns)
  const [sliceKey, setSliceKey] = useState('')
  const slice = studioFlywheelReviewSliceOf(sliceKey)
  const [preview, setPreview] = useState<StudioFlywheelTurnList | null>(null)
  const [name, setName] = useState('')
  const [judgeModel, setJudgeModel] = useState('')
  const [busy, setBusy] = useState(false)

  async function loadPreview(): Promise<void> {
    setBusy(true)
    try {
      setPreview(await studioApi.flywheelReviewPreview(agentId, day, slice.filter, limit))
    } catch (error: unknown) {
      await alert({ title: '筛选失败', message: studioErrorMessage(error), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  async function launch(): Promise<void> {
    setBusy(true)
    try {
      const { reviewId } = await studioApi.createFlywheelReview(studioFlywheelReviewRequestOf({ agentId, day, slice, limit, name, judgeModel }))
      context.onReviewCreated(reviewId)
    } catch (error: unknown) {
      await alert({ title: '发起评审失败', message: studioFlywheelRefusalText('review', studioErrorCode(error), studioErrorMessage(error), studioErrorReason(error)), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  if (preview !== null) {
    const hits = preview.total
    return (
      <StudioSideDrawer
        backLabel="上一步"
        footer={(
          <>
            <button className="btn" onClick={onClose} type="button">取消</button>
            <button className="btn btn-accent" disabled={busy || hits === 0 || !isStudioFlywheelReviewModel(judgeModel)} onClick={() => void launch()} type="button">发起（{hits} 轮）</button>
          </>
        )}
        onBack={() => setPreview(null)}
        onClose={onClose}
        title="确认筛选结果"
        width={520}
      >
        <StudioFlywheelNewReviewConfirm day={day} judgeModel={judgeModel} name={name} onJudgeModel={setJudgeModel} onName={setName} preview={preview} slice={slice} />
      </StudioSideDrawer>
    )
  }

  return (
    <StudioSideDrawer
      footer={(
        <>
          <button className="btn" onClick={onClose} type="button">取消</button>
          <button className="btn btn-accent" disabled={busy || !isStudioFlywheelReviewDay(day)} onClick={() => void loadPreview()} type="button">查看筛选结果</button>
        </>
      )}
      onClose={onClose}
      title="发起评审"
      width={520}
    >
      <StudioFlywheelNewReviewPick agentId={agentId} day={day} limit={limit} maxTurns={maxTurns} onDay={setDay} onLimit={setLimit} onSlice={picked => setSliceKey(picked.key)} slice={slice} />
    </StudioSideDrawer>
  )
}
