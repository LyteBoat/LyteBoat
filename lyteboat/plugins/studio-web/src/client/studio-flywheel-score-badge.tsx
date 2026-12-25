/**
 * One turn's automatic score on a session's page: the badge in a timeline
 * row's status cell, and the lines in the detail of the turn's question.
 * @module @lyteboat/studio-web/client/studio-flywheel-score-badge
 */

import type { StudioFlywheelTurnScore } from '@lyteboat/contracts/studio-flywheel'
import { studioFlywheelScoreBadgeText } from './studio-flywheel-score-session.ts'
import { STUDIO_SCORING_VERDICT_LABELS, studioAutoScoreDimensionsText } from './studio-flywheel-scoring.ts'
import { StudioSessionDetailLine } from './studio-session-detail-table.tsx'

/** The badge: `自动` and the score, in the verdict's tone. */
export function StudioFlywheelScoreBadge({ score }: { score: StudioFlywheelTurnScore }) {
  const { score: scoreText, tone, title } = studioFlywheelScoreBadgeText(score)
  return <span className={`sd-verdict ${tone}`} title={title}>自动 {scoreText}</span>
}

/** The 自动评分 line of a detail table, and the 评语 line when the judge's summary is kept. */
export function StudioFlywheelScoreLines({ score }: { score: StudioFlywheelTurnScore }) {
  return (
    <>
      <StudioSessionDetailLine label="自动评分">
        <StudioFlywheelScoreBadge score={score} />
        <span className="sd-muted">{STUDIO_SCORING_VERDICT_LABELS[score.verdict]}</span>
        <span className="sd-muted">{studioAutoScoreDimensionsText(score.dimensionScores)}</span>
      </StudioSessionDetailLine>
      {score.summary !== undefined && score.summary !== '' && (
        <StudioSessionDetailLine label="评语"><span className="sdt-wrap">{score.summary}</span></StudioSessionDetailLine>
      )}
    </>
  )
}
