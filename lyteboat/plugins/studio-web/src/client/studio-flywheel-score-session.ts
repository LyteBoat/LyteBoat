/**
 * The flywheel's scores on a session's page, before any drawing: the
 * session's judged turns by turn number, read page by page, which timeline
 * rows carry a turn's score, and what the score's badge says.
 * @module @lyteboat/studio-web/client/studio-flywheel-score-session
 */

import type { StudioTimelineItem } from '@lyteboat/contracts/studio'
import type { StudioFlywheelSessionScores, StudioFlywheelTurnScore } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_SCORING_VERDICT_TONES, studioAutoScoreDimensionsText, studioScoringTotalText } from './studio-flywheel-scoring.ts'

/** A session's judged turns by turn number. */
export type StudioFlywheelScoresByTurn = ReadonlyMap<number, StudioFlywheelTurnScore>

/** What a score's badge shows: its text, the tone class of its verdict, and its tooltip. */
interface StudioFlywheelScoreBadgeText {
  text: string
  tone: typeof STUDIO_SCORING_VERDICT_TONES[StudioFlywheelTurnScore['verdict']]
  title: string
}

/**
 * Reads a session's scores to the end.
 * @param readPage - one page of the scores, from an offset.
 * @returns every judged turn by turn number; it stops at `total`, or at a page that comes back empty.
 */
export async function readStudioFlywheelSessionScores(readPage: (offset: number) => Promise<StudioFlywheelSessionScores>): Promise<StudioFlywheelScoresByTurn> {
  const byTurn = new Map<number, StudioFlywheelTurnScore>()
  let offset = 0
  for (;;) {
    const { evaluations, total } = await readPage(offset)
    for (const score of evaluations) byTurn.set(score.turn, score)
    offset += evaluations.length
    if (evaluations.length === 0 || offset >= total) return byTurn
  }
}

/**
 * The score a timeline row carries: its turn's, on a row that shows what was
 * said or done in that turn. History brought in from outside was not judged,
 * and the rows only lyteboat has say all they know themselves.
 */
export function studioFlywheelScoreOfRow(scores: StudioFlywheelScoresByTurn, item: StudioTimelineItem): StudioFlywheelTurnScore | undefined {
  switch (item.kind) {
    case 'user':
    case 'assistant': return item.imported ? undefined : scores.get(item.turn)
    case 'tool': return scores.get(item.turn)
    case 'skill':
    case 'aux':
    case 'compaction':
    case 'turn-end': return undefined
  }
}

/** @returns the badge of one turn's score: `自动 4.2`, toned by the verdict; the tooltip lists the dimensions and, on the next line, the judge's summary. */
export function studioFlywheelScoreBadgeText({ score, verdict, dimensionScores, summary }: StudioFlywheelTurnScore): StudioFlywheelScoreBadgeText {
  const dimensions = `自动评分：${studioAutoScoreDimensionsText(dimensionScores)}`
  return {
    text: `自动 ${studioScoringTotalText(score)}`,
    tone: STUDIO_SCORING_VERDICT_TONES[verdict],
    title: summary === undefined || summary === '' ? dimensions : `${dimensions}\n${summary}`,
  }
}
