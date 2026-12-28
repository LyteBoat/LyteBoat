/**
 * What the 运行 drawer computes of one day's scoring state: how the automatic
 * scoring stands, how far the day got, whether the drawer goes on reading,
 * the rate tiers, and the job list's status filter. It also words the
 * refusals of the drawer's writes; the API's own message is English and
 * shown only for a refusal the page has no words for.
 * @module @lyteboat/studio-web/client/studio-flywheel-run-progress
 */

import type { FlywheelJobStatus, FlywheelRateTier } from '@lyteboat/contracts/flywheel'
import type { StudioErrorCode } from '@lyteboat/contracts/studio'
import type { StudioFlywheelStatus } from '@lyteboat/contracts/studio-flywheel'
import { studioFlywheelPreconditionText } from './studio-flywheel-refusal-copy.ts'
import { studioInsightTurnProgress } from './studio-insight-status-badge.ts'

/** The rate tiers in the order the 速率 control lists them. */
export const STUDIO_FLYWHEEL_RATE_OPTIONS: readonly { id: FlywheelRateTier; label: string }[] = [
  { id: 'adaptive', label: '自适应' },
  { id: 'x2', label: '2×' },
  { id: 'x4', label: '4×' },
]

/** One segment of the job list's status filter. */
type StudioFlywheelJobFilter = 'all' | 'running' | 'queued' | 'failed' | 'done'

/** The job list's status filter, in the order its segments stand. */
export const STUDIO_FLYWHEEL_JOB_FILTERS: readonly { id: StudioFlywheelJobFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'running', label: '运行中' },
  { id: 'queued', label: '待处理' },
  { id: 'failed', label: '失败' },
  { id: 'done', label: '已完成' },
]

/** The job status a filter segment asks the Studio for; undefined for every status. */
export function studioFlywheelJobStatusOf(filter: StudioFlywheelJobFilter): FlywheelJobStatus | undefined {
  return filter === 'all' ? undefined : filter
}

/**
 * @param status - the day's scoring state.
 * @returns the 进度 figure: the jobs done over all of the day's, and that share as a whole percentage when the day has a job.
 */
export function studioFlywheelRunProgress(status: StudioFlywheelStatus): { value: string; note?: string } {
  const { done, total } = studioInsightTurnProgress(status)
  return { value: `${String(done)} / ${String(total)}`, ...total > 0 ? { note: `${String(Math.round((done / total) * 100))}%` } : {} }
}

/**
 * @param status - the day's scoring state.
 * @returns how the 自动分析 row stands: 未运行 while scoring is off or no scoring process serves the agent, 已暂停 while held, else 运行中; `active` lights the row's dot, and `unserved` adds the badge that says why nothing runs.
 */
export function studioFlywheelRunState(status: StudioFlywheelStatus): { text: string; active: boolean; unserved: boolean } {
  if (!status.evaluationEnabled) return { text: '未运行', active: false, unserved: false }
  if (!status.served) return { text: '未运行', active: false, unserved: true }
  return status.monitoringPaused ? { text: '已暂停', active: false, unserved: false } : { text: '运行中', active: true, unserved: false }
}

/**
 * Whether the drawer reads the state and the jobs again: jobs of the day are
 * queued or running, scoring is on and not held, and a scoring process is
 * there to run them. Jobs queued behind a stopped process stay queued, so the
 * drawer stops.
 */
export function isStudioFlywheelRunWatched(status: StudioFlywheelStatus | null): boolean {
  return status !== null && status.evaluationEnabled && status.served && !status.monitoringPaused && studioInsightTurnProgress(status).active > 0
}

/**
 * @param code - why a write of the flywheel's pages was refused.
 * @param message - the error's own message.
 * @param reason - which precondition failed, as `studioErrorReason` reads it.
 * @returns what the alert says: for a failed precondition, what stands in the way of the scoring.
 */
export function studioFlywheelWriteErrorText(code: StudioErrorCode | 'unreachable' | undefined, message: string, reason?: string): string {
  return code === 'precondition_failed' ? studioFlywheelPreconditionText(reason) : message
}

/**
 * @param code - why scoring a day again was refused.
 * @param message - the error's own message.
 * @param reason - which precondition failed, as `studioErrorReason` reads it.
 * @returns what the alert says; a day that has not begun has nothing to score.
 */
export function studioFlywheelReassessErrorText(code: StudioErrorCode | 'unreachable' | undefined, message: string, reason?: string): string {
  return code === 'invalid_request' ? '这一天还没有开始，没有可以重新评分的轮次' : studioFlywheelWriteErrorText(code, message, reason)
}
