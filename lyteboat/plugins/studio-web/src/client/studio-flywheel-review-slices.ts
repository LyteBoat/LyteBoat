/**
 * What 发起评审 offers to review: the conditions of its radios, each one turn
 * filter with its count in a day's statistics, the day and the model as a
 * person types them, and the request a chosen condition makes.
 * @module @lyteboat/studio-web/client/studio-flywheel-review-slices
 */

import type { FlywheelInsightAnomaly, FlywheelTurnFilter } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelAlignment, StudioFlywheelReviewCreateRequest } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_FLYWHEEL_LOW_TURN_BELOW } from './studio-flywheel-scoring.ts'

/**
 * The most turns a review takes in any deployment; repeats
 * `FLYWHEEL_REVIEW_MAX_TURNS` of the contract. A deployment may allow fewer:
 * its own limit is `reviewMaxTurns` of the scoring state, and this stands in
 * only where the page has not read that.
 */
export const STUDIO_FLYWHEEL_REVIEW_MAX_TURNS = 200

/** How many turns 发起评审 proposes to review. */
export const STUDIO_FLYWHEEL_REVIEW_DEFAULT_TURNS = 50

/** One condition of 发起评审. */
export interface StudioFlywheelReviewSlice {
  key: string
  label: string
  /** The label inside a review's default name. */
  shortLabel: string
  filter: FlywheelTurnFilter
  /** How many turns of the statistics' days the condition matches. */
  count(alignment: StudioFlywheelAlignment): number
}

function anomalyCount(alignment: StudioFlywheelAlignment, key: FlywheelInsightAnomaly['key']): number {
  return alignment.anomalies.find(anomaly => anomaly.key === key)?.count ?? 0
}

function anomalySlice(key: FlywheelInsightAnomaly['key'], label: string): StudioFlywheelReviewSlice {
  return { key, label, shortLabel: label, filter: { anomaly: key }, count: alignment => anomalyCount(alignment, key) }
}

const LOW_SCORE_SLICE: StudioFlywheelReviewSlice = {
  key: 'low', label: `低分（< ${String(STUDIO_FLYWHEEL_LOW_TURN_BELOW)} 分）`, shortLabel: '低分', filter: { quality: 'low' }, count: alignment => alignment.totals.lowScoreTurns,
}

/** The conditions, in the order the radios list them. */
export const STUDIO_FLYWHEEL_REVIEW_SLICES: readonly StudioFlywheelReviewSlice[] = [
  LOW_SCORE_SLICE,
  { key: 'context_loss', label: '上下文丢失', shortLabel: '上下文丢失', filter: { contextLoss: true }, count: alignment => alignment.totals.contextLossTurns },
  anomalySlice('boundary_violation', 'P0 红线越界'),
  anomalySlice('false_rejection', 'P1 误拦'),
  anomalySlice('tool_error', 'P1 工具异常'),
  {
    key: 'verification_failed', label: 'P2 数值核验失败', shortLabel: 'P2 数值核验失败',
    filter: { verification: 'verification_failed' }, count: alignment => alignment.totals.verificationFailedTurns,
  },
  { key: 'clarification', label: '澄清', shortLabel: '澄清', filter: { clarification: true }, count: alignment => alignment.totals.clarificationTurns },
  { key: 'new_demand', label: '新需求', shortLabel: '新需求', filter: { newDemand: true }, count: alignment => alignment.totals.newDemandTurns },
]

/** @returns the condition of that key; 低分, the one picked when the drawer opens, for a key no condition has. */
export function studioFlywheelReviewSliceOf(key: string): StudioFlywheelReviewSlice {
  return STUDIO_FLYWHEEL_REVIEW_SLICES.find(slice => slice.key === key) ?? LOW_SCORE_SLICE
}

/** @returns whether `day` is written `2026-12-21` and is a day of the calendar. */
export function isStudioFlywheelReviewDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false
  const parsed = new Date(`${day}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day
}

/** @returns whether `model` is empty, which leaves the agent's own, or written `provider/model`. */
export function isStudioFlywheelReviewModel(model: string): boolean {
  return model.trim() === '' || /^[^/\s]+\/\S+$/u.test(model.trim())
}

/**
 * @param typed - what a person typed as 最多评审轮次.
 * @param maxTurns - the most turns one review takes in this deployment.
 * @returns the typed text as a whole number between 1 and `maxTurns`.
 */
export function studioFlywheelReviewTurnLimit(typed: string, maxTurns: number): number {
  const limit = Math.floor(Number(typed))
  return Number.isFinite(limit) ? Math.min(Math.max(limit, 1), maxTurns) : 1
}

/** The name a review of one day's condition gets when the person writes none. */
export function studioFlywheelReviewDefaultName(day: string, slice: StudioFlywheelReviewSlice): string {
  return `深度评审 · ${day} · ${slice.shortLabel}`
}

/**
 * @param choice - the day, the condition, the most turns, and the name and the model as typed; a blank name gets the default, a blank model is left out.
 * @returns the request that starts the review.
 */
export function studioFlywheelReviewRequestOf({ agentId, day, slice, limit, name, judgeModel }: {
  agentId: string
  day: string
  slice: StudioFlywheelReviewSlice
  limit: number
  name: string
  judgeModel: string
}): StudioFlywheelReviewCreateRequest {
  return {
    agentId,
    name: name.trim() === '' ? studioFlywheelReviewDefaultName(day, slice) : name.trim(),
    ...judgeModel.trim() === '' ? {} : { judgeModel: judgeModel.trim() },
    filter: { ...slice.filter, day, limit },
  }
}
