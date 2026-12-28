/**
 * Which turn a quote mark of a daily report cites, told from the mark as the
 * report shows it: `[Q3]` is the reference named `Q3`.
 * @module @lyteboat/studio-web/client/studio-insight-report-citation
 */

import type { StudioFlywheelReport } from '@lyteboat/contracts/studio-flywheel'

/**
 * @param text - a quote mark's text with its brackets; null when the element holds none.
 * @param references - the quote marks the report has a turn for.
 * @returns the turn the mark cites; null when the text is no mark of this report.
 */
export function studioInsightReportCitationOf(text: string | null, references: StudioFlywheelReport['references']): { sessionId: string; turn: number } | null {
  const name = /^\[(.+)\]$/.exec(text?.trim() ?? '')?.[1]
  const reference = references.find(candidate => candidate.ref === name)
  return reference === undefined ? null : { sessionId: reference.sessionId, turn: reference.turn }
}
