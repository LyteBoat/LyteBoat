/**
 * 运行, the drawer of one day's scoring: the switch that turns the agent's
 * scoring on and off, holding and resuming the automatic scoring, the rate,
 * the day's progress and today's tokens, and the day's jobs. It reads the
 * day's state and jobs itself, so any page hosts it, and reads them again
 * while jobs move under a scoring process. A viewer's controls are disabled.
 * @module @lyteboat/studio-web/client/studio-flywheel-run-drawer
 */

import { useCallback, useState } from 'react'
import type { FlywheelRateTier } from '@lyteboat/contracts/flywheel'
import type { StudioErrorCode } from '@lyteboat/contracts/studio'
import type { StudioFlywheelJobList, StudioFlywheelStatus } from '@lyteboat/contracts/studio-flywheel'
import { studioApi, studioErrorCode, studioErrorMessage, studioErrorReason } from './studio-api-client.ts'
import { useStudioPolling, useStudioReading } from './studio-call-state.ts'
import { useStudioAlert, useStudioConfirm } from './studio-confirm-dialog.tsx'
import {
  STUDIO_FLYWHEEL_JOBS_SHOWN_MAX, STUDIO_FLYWHEEL_JOB_KIND_LABELS, STUDIO_FLYWHEEL_JOB_STATUS_LABELS, studioFlywheelCutListText, studioFlywheelDurationText, studioFlywheelShortId,
  studioFlywheelTokenText,
} from './studio-flywheel-labels.ts'
import { STUDIO_FLYWHEEL_UNSERVED_TEXT } from './studio-flywheel-refusal-copy.ts'
import {
  STUDIO_FLYWHEEL_JOB_FILTERS, STUDIO_FLYWHEEL_RATE_OPTIONS, isStudioFlywheelRunWatched, studioFlywheelJobStatusOf, studioFlywheelReassessErrorText, studioFlywheelRunProgress,
  studioFlywheelRunState, studioFlywheelWriteErrorText,
} from './studio-flywheel-run-progress.ts'
import type { StudioFlywheelDrawerContext } from './studio-flywheel-workspace.ts'
import { StudioInsightLoadError, StudioInsightMetric, StudioInsightSectionHead } from './studio-insight-primitives.tsx'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

const RUN_POLL_MS = 2500

type StudioFlywheelJobFilter = typeof STUDIO_FLYWHEEL_JOB_FILTERS[number]['id']
type StudioFlywheelWriteErrorText = (code: StudioErrorCode | 'unreachable' | undefined, message: string, reason?: string) => string

function StudioFlywheelJobsTable({ jobs }: { jobs: StudioFlywheelJobList['jobs'] }) {
  return (
    <table className="flywheel-table">
      <thead>
        <tr>
          <th style={{ width: 80 }}>类型</th>
          <th>问题</th>
          <th style={{ width: 88 }}>会话</th>
          <th style={{ width: 64 }}>状态</th>
          <th className="num" style={{ width: 40 }}>尝试</th>
          <th className="num" style={{ width: 56 }}>耗时</th>
          <th className="num" style={{ width: 56 }}>Token</th>
        </tr>
      </thead>
      <tbody>
        {jobs.map(job => (
          <tr key={job.id}>
            <td><span className="badge">{STUDIO_FLYWHEEL_JOB_KIND_LABELS[job.kind]}</span></td>
            <td className="flywheel-cell-clip" title={job.errorCode ?? job.question ?? undefined}>{job.question === null || job.question === '' ? '—' : job.question}</td>
            <td className="flywheel-meta" title={job.sessionId ?? undefined}>{studioFlywheelShortId(job.sessionId)}</td>
            <td><span className={`badge ${job.status === 'failed' ? 'err' : ''}`}>{STUDIO_FLYWHEEL_JOB_STATUS_LABELS[job.status]}</span></td>
            <td className="num">{job.attempts}</td>
            <td className="num">{studioFlywheelDurationText(job.durationMs)}</td>
            <td className="num">{studioFlywheelTokenText(job.usedTokens)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/**
 * @param locked - a write is under way or the user may not write: the switch and the rate take no input.
 * @param onToggle - turns scoring on or off.
 * @param onPause - holds or resumes the automatic scoring; undefined for a user who may not.
 * @param onRate - sets the rate tier.
 */
function StudioFlywheelRunSettings({ status, locked, onToggle, onPause, onRate }: {
  status: StudioFlywheelStatus
  locked: boolean
  onToggle(enabled: boolean): void
  onPause: ((paused: boolean) => void) | undefined
  onRate(rateTier: FlywheelRateTier): void
}) {
  const enabled = status.evaluationEnabled
  const paused = status.monitoringPaused
  const state = studioFlywheelRunState(status)
  return (
    <>
      <div className="flywheel-kv">
        <span>飞轮</span>
        <span className="flywheel-kv-value">
          <button aria-checked={enabled} aria-label="飞轮" className={`ui-switch ${enabled ? 'on' : ''}`} disabled={locked} onClick={() => onToggle(!enabled)} role="switch" type="button">
            <span className="ui-switch-knob" />
          </button>
          {enabled ? '已开启' : '已关闭'}
        </span>
      </div>
      <div className="flywheel-kv flywheel-kv-tall">
        <span>自动分析</span>
        <span className="flywheel-kv-value">
          <span className={`flywheel-dot ${state.active ? 'accent' : ''}`} />
          {state.text}
          {state.unserved && <span className="badge warn" title="没有评分进程在运行。启动 lyteboat flywheel 后，新对话和排队的任务才会评分">{STUDIO_FLYWHEEL_UNSERVED_TEXT}</span>}
          {onPause !== undefined && enabled && <button className="btn" disabled={locked} onClick={() => onPause(!paused)} style={{ marginLeft: 'auto' }} type="button">{paused ? '恢复' : '暂停'}</button>}
        </span>
      </div>
      <div className="flywheel-kv flywheel-kv-tall">
        <span>速率</span>
        <span className="flywheel-kv-value">
          <div aria-label="速率" className="segmented" role="group">
            {STUDIO_FLYWHEEL_RATE_OPTIONS.map(option => (
              <button aria-pressed={option.id === status.rateTier} className="segmented-option" disabled={locked} key={option.id} onClick={() => onRate(option.id)} type="button">{option.label}</button>
            ))}
          </div>
        </span>
      </div>
    </>
  )
}

/**
 * @param agentName - the agent's display name, for the question before scoring is switched off.
 * @param day - the day whose scoring the drawer shows, in the agent's time zone.
 */
export function StudioFlywheelRunDrawer({ context, agentName, day, onClose }: { context: StudioFlywheelDrawerContext; agentName: string; day: string; onClose(): void }) {
  const { agentId, editable, reloadWorkspace } = context
  const alert = useStudioAlert()
  const confirm = useStudioConfirm()
  const [jobFilter, setJobFilter] = useState<StudioFlywheelJobFilter>('all')
  const [busy, setBusy] = useState(false)
  const jobStatus = studioFlywheelJobStatusOf(jobFilter)
  const statusReading = useStudioReading(useCallback(() => studioApi.flywheelStatus(agentId, day), [agentId, day]))
  const jobsReading = useStudioReading(useCallback(() => studioApi.flywheelJobs(agentId, day, jobStatus), [agentId, day, jobStatus]))
  const reloadStatus = statusReading.reload
  const reloadJobs = jobsReading.reload
  const reloadRun = useCallback(async () => { await Promise.all([reloadStatus(), reloadJobs()]) }, [reloadStatus, reloadJobs])
  const status = statusReading.answer
  const jobs = jobsReading.answer?.jobs ?? null
  // More jobs matched than one answer lists: the rows on screen are not all of them, so their number is no total.
  const jobsCut = jobsReading.answer?.truncated === true

  useStudioPolling(isStudioFlywheelRunWatched(status), reloadRun, RUN_POLL_MS)

  /** Run a write; on success read the drawer and the page again, on a refusal say why. */
  async function write(failTitle: string, action: () => Promise<unknown>, textOf: StudioFlywheelWriteErrorText = studioFlywheelWriteErrorText): Promise<void> {
    setBusy(true)
    try {
      await action()
      void reloadRun()
      reloadWorkspace()
    } catch (error: unknown) {
      await alert({ title: failTitle, message: textOf(studioErrorCode(error), studioErrorMessage(error), studioErrorReason(error)), tone: 'danger' })
      // Refused because nothing would do the work: the drawer may still show the state it was opened in.
      if (studioErrorCode(error) === 'precondition_failed') void reloadRun()
    } finally {
      setBusy(false)
    }
  }

  async function toggleScoring(enabled: boolean): Promise<void> {
    if (!enabled) {
      const confirmed = await confirm({ title: '关闭飞轮', message: `${agentName}的新对话不再分析和打分。已有的数据和问题还能看，随时可以再开。`, confirmLabel: '关闭飞轮' })
      if (!confirmed) return
    }
    await write(enabled ? '开启飞轮失败' : '关闭飞轮失败', () => studioApi.setFlywheelScoring({ agentId, enabled }))
  }

  async function reassess(): Promise<void> {
    const confirmed = await confirm({ title: '重新评分', message: `${day} 的轮次全部重新分析，已有的评价会被覆盖，会调用评审模型。`, confirmLabel: '重新评分' })
    if (confirmed) await write('重新评分失败', () => studioApi.reassessFlywheelDay({ agentId, day }), studioFlywheelReassessErrorText)
  }

  const progress = status === null ? null : studioFlywheelRunProgress(status)
  const headerActions = editable && status !== null && status.evaluationEnabled
    ? <button className="btn" disabled={busy} onClick={() => void reassess()} type="button">重新评分</button>
    : undefined
  const loadError = statusReading.error ?? jobsReading.error

  return (
    <StudioSideDrawer headerActions={headerActions} onClose={onClose} title={`运行 · ${day}`} width={880}>
      {status !== null && (
        <StudioFlywheelRunSettings
          locked={busy || !editable}
          onPause={editable ? paused => void write(paused ? '暂停失败' : '恢复失败', () => studioApi.setFlywheelMonitoring({ agentId, paused })) : undefined}
          onRate={(rateTier) => { if (rateTier !== status.rateTier) void write('调整速率失败', () => studioApi.setFlywheelRate({ agentId, rateTier })) }}
          onToggle={enabled => void toggleScoring(enabled)}
          status={status}
        />
      )}
      <div className="flywheel-metrics" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', marginTop: 24 }}>
        <StudioInsightMetric label="进度" note={progress?.note} value={progress?.value ?? '—'} />
        <StudioInsightMetric label="Token" note="今天已用" value={studioFlywheelTokenText(status?.usedTokensToday)} />
      </div>
      <section className="flywheel-section" style={{ marginTop: 32 }}>
        <StudioInsightSectionHead title="任务">
          <div aria-label="任务状态" className="segmented" role="group">
            {STUDIO_FLYWHEEL_JOB_FILTERS.map(option => (
              <button aria-pressed={option.id === jobFilter} className="segmented-option" key={option.id} onClick={() => setJobFilter(option.id)} type="button">
                {option.label}
                {option.id === 'all' && jobFilter === 'all' && jobs !== null && !jobsCut && <span className="flywheel-segmented-count">{jobs.length}</span>}
              </button>
            ))}
          </div>
        </StudioInsightSectionHead>
        {loadError !== null && <StudioInsightLoadError error={loadError} onRetry={() => void reloadRun()} />}
        {jobs !== null && jobs.length === 0 && <div className="flywheel-empty">当前筛选下没有任务</div>}
        {jobsCut && <p className="flywheel-note" role="note">{studioFlywheelCutListText(STUDIO_FLYWHEEL_JOBS_SHOWN_MAX)}</p>}
        {jobs !== null && jobs.length > 0 && <StudioFlywheelJobsTable jobs={jobs} />}
      </section>
    </StudioSideDrawer>
  )
}
