/**
 * The flywheel's scores on a session's page, before any drawing: the
 * session's judged turns by turn number, read page by page, which timeline
 * row carries a turn's score, and what the score's badge says.
 * @module @lyteboat/studio-web/client/studio-flywheel-score-session
 */

import type { StudioTimelineItem } from '@lyteboat/contracts/studio'
import type { StudioFlywheelSessionScores, StudioFlywheelTurnScore } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_SCORING_VERDICT_TONES, studioAutoScoreDimensionsText, studioScoringTotalText } from './studio-flywheel-scoring.ts'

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
