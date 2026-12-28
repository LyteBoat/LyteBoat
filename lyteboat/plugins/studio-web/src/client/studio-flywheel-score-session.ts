/**
 * The flywheel's scores on a session's page, before any drawing: the
 * session's judged turns by turn number, read page by page, which timeline
 * row carries a turn's score, and what the score's badge says; and, for
 * editors, each turn's latest deep review: which badge a row shows once a
 * review has something to say, what a person decided about it, and which
 * turns can still be picked for a review.
 * @module @lyteboat/studio-web/client/studio-flywheel-score-session
 */

import type { StudioTimelineItem } from '@lyteboat/contracts/studio'
import type { StudioFlywheelIssue, StudioFlywheelSessionScores, StudioFlywheelTurnScore } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_SCORING_VERDICT_LABELS, STUDIO_SCORING_VERDICT_TONES, studioAutoScoreDimensionsText, studioScoringTotalText } from './studio-flywheel-scoring.ts'

/** A session's judged turns by turn number. */
export type StudioFlywheelScoresByTurn = ReadonlyMap<number, StudioFlywheelTurnScore>

/** What a score's badge shows: the score it writes after `自动`, the tone class of its verdict, and its tooltip. */
interface StudioFlywheelScoreBadgeText {
  score: string
  tone: typeof STUDIO_SCORING_VERDICT_TONES[StudioFlywheelTurnScore['verdict']]
  title: string
}

/**
 * Reads a session's scores to the end, unless the reader stops wanting them.
 * @param readPage - one page of the scores, from an offset.
 * @param cancelled - whether the scores are no longer wanted (the page left the session); asked after each page, and no page is read after it says so.
 * @returns every judged turn by turn number, read up to `total` or to a page that comes back empty; null when cancelled first.
 */
export async function readStudioFlywheelSessionScores(readPage: (offset: number) => Promise<StudioFlywheelSessionScores>, cancelled: () => boolean): Promise<StudioFlywheelScoresByTurn | null> {
  const byTurn = new Map<number, StudioFlywheelTurnScore>()
  let offset = 0
  for (;;) {
    const { evaluations, total } = await readPage(offset)
    if (cancelled()) return null
    for (const score of evaluations) byTurn.set(score.turn, score)
    offset += evaluations.length
    if (evaluations.length === 0 || offset >= total) return byTurn
  }
}

/**
 * The score a timeline row carries: its turn's, on the question that opened
 * the turn. History brought in from outside was not judged.
 */
export function studioFlywheelScoreOfRow(scores: StudioFlywheelScoresByTurn, item: StudioTimelineItem): StudioFlywheelTurnScore | undefined {
  return item.kind === 'user' && !item.imported ? scores.get(item.turn) : undefined
}

/** @returns the badge of one turn's score: the score as `4.2`, a dash without one, toned by the verdict; the tooltip lists the dimensions and, on the next line, the judge's summary. */
export function studioFlywheelScoreBadgeText({ score, verdict, dimensionScores, summary }: StudioFlywheelTurnScore): StudioFlywheelScoreBadgeText {
  const dimensions = `自动评分：${studioAutoScoreDimensionsText(dimensionScores)}`
  return {
    score: studioScoringTotalText(score),
    tone: STUDIO_SCORING_VERDICT_TONES[verdict],
    title: summary === undefined || summary === '' ? dimensions : `${dimensions}\n${summary}`,
  }
}

/** A session's latest review turn per turn number. */
export type StudioFlywheelReviewsByTurn = ReadonlyMap<number, StudioFlywheelIssue>

/** @returns the review turns by turn number; of two for one turn the later in the list stays. */
export function studioFlywheelReviewsByTurn(turns: readonly StudioFlywheelIssue[]): StudioFlywheelReviewsByTurn {
  return new Map(turns.map(turn => [turn.turn, turn]))
}

/** The turns of a timeline a deep review can be asked for: those a question of this session opened. */
export function studioFlywheelReviewableTurnOf(item: StudioTimelineItem): number | undefined {
  return item.kind === 'user' && !item.imported ? item.turn : undefined
}

/** Where a turn's latest review stands: judged with a verdict, on its way, failed, or as good as none (skipped, or judged without a verdict). */
export function studioFlywheelReviewStanding(review: StudioFlywheelIssue | undefined): 'judged' | 'running' | 'failed' | 'none' {
  if (review === undefined) return 'none'
  switch (review.judgeStatus) {
    case 'pending': return 'running'
    case 'error': return 'failed'
    case 'skipped': return 'none'
    case 'done': return review.verdict === undefined ? 'none' : 'judged'
  }
}

/**
 * What a turn's row shows in its status cell when the row has nothing else
 * to say: the review's verdict once a review has one, where a review stands
 * while it runs or after it failed, else the automatic score.
 */
export type StudioFlywheelSessionRowBadge =
  | { kind: 'review'; review: StudioFlywheelIssue; text: string; tone: typeof STUDIO_SCORING_VERDICT_TONES[StudioFlywheelTurnScore['verdict']]; title: string }
  | { kind: 'standing'; text: string; tone: 'err' | 'muted' }
  | { kind: 'score'; score: StudioFlywheelTurnScore }

/**
 * @param review - the turn's latest review turn; undefined for a viewer and for a turn never reviewed.
 * @param score - the turn's automatic score.
 * @returns the badge; undefined when the turn has neither.
 */
export function studioFlywheelSessionRowBadge(review: StudioFlywheelIssue | undefined, score: StudioFlywheelTurnScore | undefined): StudioFlywheelSessionRowBadge | undefined {
  const standing = studioFlywheelReviewStanding(review)
  if (review !== undefined && review.verdict !== undefined && standing === 'judged') {
    const label = STUDIO_SCORING_VERDICT_LABELS[review.verdict]
    return {
      kind: 'review',
      review,
      text: review.score === undefined ? label : `${label} ${studioScoringTotalText(review.score)}`,
      tone: STUDIO_SCORING_VERDICT_TONES[review.verdict],
      title: review.review?.summary === undefined || review.review.summary === '' ? '查看评审详情' : review.review.summary,
    }
  }
  if (standing === 'running') return { kind: 'standing', text: '评审中…', tone: 'muted' }
  if (standing === 'failed') return { kind: 'standing', text: '评审出错', tone: 'err' }
  return score === undefined ? undefined : { kind: 'score', score }
}

/** @returns why a turn cannot be reviewed again: a person already confirmed or rejected its latest review; null when it can. */
export function studioFlywheelReviewLockText(review: StudioFlywheelIssue | undefined): string | null {
  if (review?.confirmState === 'confirmed') return '已人工确认，不再重评'
  if (review?.confirmState === 'rejected') return '已人工驳回，不再重评'
  return null
}

/** @returns what a person decided about a judged review turn, or that a verdict other than good still waits for one; null for a good turn nobody touched. */
export function studioFlywheelReviewHumanText({ confirmState, verdict }: StudioFlywheelIssue): string | null {
  if (confirmState === 'confirmed') return '已人工确认'
  if (confirmState === 'rejected') return '已人工驳回'
  return verdict !== undefined && verdict !== 'good' ? '待人工确认' : null
}

/**
 * @param turns - the session's reviewable turns, in order.
 * @param reviews - their latest reviews.
 * @returns the turns picked when a person starts choosing: those no person has decided and no review has judged or is judging.
 */
export function studioFlywheelTurnsToReview(turns: readonly number[], reviews: StudioFlywheelReviewsByTurn): number[] {
  return turns.filter((turn) => {
    const standing = studioFlywheelReviewStanding(reviews.get(turn))
    return studioFlywheelReviewLockText(reviews.get(turn)) === null && standing !== 'judged' && standing !== 'running'
  })
}
