/**
 * What the 业务洞察 header's badge says of an agent's scoring: off, without a
 * scoring process, not ready, under way with how far it got, held, or
 * watching; and whether the day's scoring is moving, which is what the page
 * waits for.
 * @module @lyteboat/studio-web/client/studio-insight-status-badge
 */

import type { StudioFlywheelStatus } from '@lyteboat/contracts/studio-flywheel'

/** How far a day's scoring got: the jobs done, all of them, and those still queued or running. */
export function studioInsightTurnProgress(status: StudioFlywheelStatus | null): { done: number; total: number; active: number } {
  const counts = status?.turnDayCounts ?? { completed: 0, pending: 0, running: 0, failed: 0 }
  const active = counts.running + counts.pending
  return { done: counts.completed, total: counts.completed + active + counts.failed, active }
}

/** The badge: its text, its tone class, the dot in front of it, and the tooltip that explains it. */
interface StudioInsightStatusBadge {
  text: string
  tone: '' | 'warn' | 'err'
  dot: 'none' | 'idle' | 'accent'
  title?: string
}

/**
 * Whether the day's scoring is under way: jobs are queued or running and a
 * scoring process is there to run them. Jobs queued behind a stopped process
 * stay queued, so the page does not wait for them.
 */
export function isStudioInsightScoringUnderWay(status: StudioFlywheelStatus | null): boolean {
  return status !== null && status.served && studioInsightTurnProgress(status).active > 0
}

/** The badge of a scoring state; null until the state is read. Without a scoring process nothing else the state says is happening, so that comes right after scoring being off. */
export function studioInsightStatusBadge(status: StudioFlywheelStatus | null): StudioInsightStatusBadge | null {
  if (status === null) return null
  if (!status.evaluationEnabled) return { text: '飞轮已关闭', tone: 'warn', dot: 'none' }
  if (!status.served) return { text: '评分服务没有运行', tone: 'warn', dot: 'none', title: '没有评分进程在运行。启动 lyteboat flywheel 后，新对话和排队的任务才会评分' }
  if (!status.ready) return { text: '模型未就绪', tone: 'err', dot: 'none', ...status.notReadyReason === undefined ? {} : { title: status.notReadyReason } }
  const progress = studioInsightTurnProgress(status)
  if (progress.active > 0) return { text: `分析中 ${String(progress.done)}/${String(progress.total)}`, tone: '', dot: 'accent' }
  return { text: status.monitoringPaused ? '自动分析已暂停' : '监控中', tone: '', dot: 'idle' }
}
