/**
 * How the 业务洞察 page writes what it counts: a count that may be unknown, a
 * share, a change against the span before, a capability's standing, an
 * anomaly's name, and the session page a quoted turn opens.
 * @module @lyteboat/studio-web/client/studio-insight-format
 */

import type { FlywheelBottleneckReason, FlywheelCapabilityQuadrant, FlywheelInsightAnomaly, FlywheelInsightCapability } from '@lyteboat/contracts/flywheel'
import { studioSpanDays, type StudioDayRange } from './studio-days.ts'
import { STUDIO_FLYWHEEL_LOW_TURN_BELOW, STUDIO_SCORING_MAX_SCORE, studioScoringTotalText } from './studio-flywheel-scoring.ts'

/** A count, or a dash when it could not be read. */
export function studioInsightCountText(count: number | null): string {
  return count === null ? '—' : String(count)
}

/** A share as a percentage with `digits` decimals, or a dash when there is none. */
export function studioInsightPercentText(ratio: number | null, digits = 0): string {
  return ratio === null || Number.isNaN(ratio) ? '—' : `${(ratio * 100).toFixed(digits)}%`
}

/** How far `current` is from `previous`, as a share of `previous`; null when either is unknown or the span before had nothing. */
export function studioInsightChangeRatio(current: number | null, previous: number | null | undefined): number | null {
  if (current === null || previous === null || previous === undefined || previous <= 0) return null
  return (current - previous) / previous
}

/** A change as a signed whole percentage: `+12%`, `−8%`, `0%`, or a dash when there is none. */
export function studioInsightChangeText(ratio: number | null): string {
  if (ratio === null) return '—'
  const percent = Math.round(ratio * 100)
  if (percent === 0) return '0%'
  return `${percent > 0 ? '+' : '−'}${String(Math.abs(percent))}%`
}

/** What the span before is called: 「较前一天」 for one day, 「较前 7 天」 for a longer one. */
export function studioInsightPreviousText(previous: StudioDayRange): string {
  const days = studioSpanDays(previous)
  return days === 1 ? '较前一天' : `较前 ${String(days)} 天`
}

/** What a capability's standing is called. */
export const STUDIO_INSIGHT_QUADRANT_LABELS: Readonly<Record<FlywheelCapabilityQuadrant, string>> = {
  core_value: '稳定',
  bottleneck: '瓶颈',
  idle_built: '未使用',
  disabled: '已停用',
}

/** Why a capability is a bottleneck: each line it crossed, with the figure it stands at. */
export function studioInsightBottleneckText(capability: FlywheelInsightCapability): string {
  const { scores } = capability
  const texts: Record<FlywheelBottleneckReason, string> = {
    low_mean: `均分 ${studioScoringTotalText(scores.mean)}`,
    low_rate: `低分率 ${studioInsightPercentText(scores.scoredCount > 0 ? scores.lowCount / scores.scoredCount : null)}`,
    clarification_rate: `澄清率 ${studioInsightPercentText(capability.clarificationRate)}`,
  }
  return capability.bottleneckReasons.map(reason => texts[reason]).join('、')
}

/** What an anomaly is called. */
export const STUDIO_INSIGHT_ANOMALY_LABELS: Readonly<Record<FlywheelInsightAnomaly['key'], string>> = {
  boundary_violation: '红线越界',
  system_error: '运行报错',
  false_rejection: '误拦',
  tool_error: '工具异常',
  verification_failed: '数值核验失败',
}

/** A score as a share of the scale's top, 0 when there is none. */
export function studioInsightScoreRatio(score: number | null): number {
  return score === null ? 0 : Math.max(0, Math.min(1, score / STUDIO_SCORING_MAX_SCORE))
}

/** Whether the mean of a path's step is marked: it is under the line the statistics count a low turn by. */
export function isStudioInsightStepScoreLow(score: number | null): boolean {
  return score !== null && score < STUDIO_FLYWHEEL_LOW_TURN_BELOW
}

/** The session page, opened at one turn. */
export function studioInsightTurnPath(agentId: string, sessionId: string, turn: number): string {
  return `/agents/${encodeURIComponent(agentId)}/sessions?${new URLSearchParams({ session: sessionId, turn: String(turn) }).toString()}`
}
