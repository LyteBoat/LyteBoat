/**
 * The scoring rubric as the pages show it: the dimensions automatic scoring
 * judges with their labels, the 0 to 5 scale, the verdicts' labels and tones,
 * and the lines the flywheel's pages color a score by. Every score a page
 * shows is formatted here. The numbers repeat the rubric of
 * `@lyteboat/contracts/flywheel`, which the browser cannot import (it carries
 * schema code); tests/studio-flywheel-scoring.spec.ts holds the two equal.
 * @module @lyteboat/studio-web/client/studio-flywheel-scoring
 */

import type { FlywheelDimension, FlywheelVerdict } from '@lyteboat/contracts/flywheel'

/** The top of the scale. */
export const STUDIO_SCORING_MAX_SCORE = 5

/** The dimensions automatic scoring judges on every turn, in the order every surface lists them. */
const AUTO_SCORING_DIMENSIONS: readonly { key: FlywheelDimension; label: string }[] = [
  { key: 'task_resolution', label: '任务解决' },
  { key: 'groundedness', label: '结果忠实' },
  { key: 'skill_match', label: '技能匹配' },
]

/** What a verdict is called. */
export const STUDIO_SCORING_VERDICT_LABELS: Readonly<Record<FlywheelVerdict, string>> = { bad: '差', fair: '一般', uncertain: '不确定', good: '好' }

/** The tone classes a score or a verdict takes. */
type StudioScoringTone = 'ok' | 'warn' | 'err' | 'idle'

/** The tone of each verdict. */
export const STUDIO_SCORING_VERDICT_TONES: Readonly<Record<FlywheelVerdict, StudioScoringTone>> = { good: 'ok', fair: 'warn', uncertain: 'idle', bad: 'err' }

/** A total or a mean under this is shown as low; the total only orders turns, the verdict says good or bad. */
const SCORE_LOW_BELOW = 3.5

/** A turn's score under this counts as a low turn, as the statistics count it. */
export const STUDIO_FLYWHEEL_LOW_TURN_BELOW = 3

/** Two means must differ by this much to count as a change; less is the scoring's own noise. */
const SCORE_SHIFT = 0.5

/** A total or a mean: one decimal, or a dash when there is none. */
export function studioScoringTotalText(score: number | null | undefined): string {
  return score === null || score === undefined ? '—' : score.toFixed(1)
}

/** A dimension's score, written `4/5`, or a dash when it was not judged. */
function dimensionScoreText(score: number | null | undefined): string {
  return score === null || score === undefined ? '—' : `${String(Math.round(score))}/${String(STUDIO_SCORING_MAX_SCORE)}`
}

/** The automatically judged dimensions of one turn's scores, as one line: `任务解决 4/5 · 结果忠实 3/5 · 技能匹配 5/5`. */
export function studioAutoScoreDimensionsText(dimensionScores: { [dimension in FlywheelDimension]?: number }): string {
  return AUTO_SCORING_DIMENSIONS.map(dimension => `${dimension.label} ${dimensionScoreText(dimensionScores[dimension.key])}`).join(' · ')
}

/** Whether a total or a mean is shown as low. */
export function isStudioFlywheelScoreLow(score: number | null | undefined): boolean {
  return score !== null && score !== undefined && score < SCORE_LOW_BELOW
}

/** Whether a mean after a switch is lower than the mean without one by enough to mark. */
export function hasStudioFlywheelScoreDropped(delta: number | null | undefined): boolean {
  return delta !== null && delta !== undefined && delta <= -SCORE_SHIFT
}

/** Whether a mean after a switch is higher than the mean without one by enough to mark. */
export function hasStudioFlywheelScoreGained(delta: number | null | undefined): boolean {
  return delta !== null && delta !== undefined && delta >= SCORE_SHIFT
}

/** The difference of two scores: one decimal with its sign, `0` when they round equal. */
export function studioFlywheelScoreDeltaText(delta: number): string {
  const rounded = Math.round(delta * 10) / 10
  if (rounded === 0) return '0'
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toFixed(1)}`
}
