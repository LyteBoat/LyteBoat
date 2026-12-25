/**
 * What the 业务洞察 header's badge says of an agent's scoring: off, not ready,
 * under way with how far it got, held, or watching.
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

/** The badge of a scoring state; null until the state is read. */
export function studioInsightStatusBadge(status: StudioFlywheelStatus | null): StudioInsightStatusBadge | null {
  if (status === null) return null
  if (!status.evaluationEnabled) return { text: '飞轮已关闭', tone: 'warn', dot: 'none' }
  if (!status.ready) return { text: '模型未就绪', tone: 'err', dot: 'none', ...status.notReadyReason === undefined ? {} : { title: status.notReadyReason } }
  const progress = studioInsightTurnProgress(status)
  if (progress.active > 0) return { text: `分析中 ${String(progress.done)}/${String(progress.total)}`, tone: '', dot: 'accent' }
  return { text: status.monitoringPaused ? '自动分析已暂停' : '监控中', tone: '', dot: 'idle' }
}
