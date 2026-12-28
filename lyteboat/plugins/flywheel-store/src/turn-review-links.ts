/**
 * Each judged turn's latest judged review turn. Several deep reviews can
 * judge one turn; the one that counts is the row judged last, and of rows
 * judged at the same time the one with the greater id. A row without a
 * verdict (waiting, failed, or skipped) is never the latest. The verdict and
 * the confirm state are read from the row's own columns, so a link outlives
 * the row's purged long text.
 * @module @lyteboat/flywheel-store/turn-review-links
 */

import type { Kysely } from 'kysely'
import { z } from 'zod'
import { FLYWHEEL_CONFIRM_STATES, FLYWHEEL_VERDICTS } from '@lyteboat/contracts/flywheel'
import type { FlywheelReviewLinkFilter, FlywheelTurnReviewLink } from '@lyteboat/contracts/flywheel'
import type { FlywheelTables } from './flywheel-tables.ts'
import { compareFlywheelText } from './insight-text-order.ts'
import { flywheelEvaluationId } from './turn-evaluation-rows.ts'

const verdictSchema = z.enum(FLYWHEEL_VERDICTS)
const confirmStateSchema = z.enum(FLYWHEEL_CONFIRM_STATES)

/**
 * @param db - the handle.
 * @param agentId - the agent.
 * @param sessionIds - only the turns of these sessions; absent: every turn of the agent.
 * @returns the latest judged review turn of each turn that has one, by the turn's evaluation id.
 * @throws when a row's verdict or confirm state is not what this build's schemas know.
 */
export async function readFlywheelTurnReviewLinks(db: Kysely<FlywheelTables>, agentId: string, sessionIds?: readonly string[]): Promise<Map<string, FlywheelTurnReviewLink>> {
  const links = new Map<string, FlywheelTurnReviewLink>()
  // No dialect agrees on an empty `in ()`; no session has no turn.
  if (sessionIds?.length === 0) return links
  let judged = db.selectFrom('flywheel_issues')
    .select(['id', 'session_id', 'turn', 'verdict', 'confirm_state', 'judged_at'])
    .where('agent_id', '=', agentId)
    .where('verdict', 'is not', null)
  if (sessionIds !== undefined) judged = judged.where('session_id', 'in', sessionIds)
  const rows = await judged.execute()
  // Oldest judgment first, so the last row written for a turn is its latest.
  rows.sort((a, b) => Number(a.judged_at ?? 0) - Number(b.judged_at ?? 0) || compareFlywheelText(a.id, b.id))
  for (const row of rows) {
    links.set(flywheelEvaluationId({ agentId, sessionId: row.session_id, turn: row.turn }), {
      issueId: row.id,
      verdict: verdictSchema.parse(row.verdict),
      confirmState: confirmStateSchema.parse(row.confirm_state),
    })
  }
  return links
}

/**
 * @param link - a turn's latest judged review turn, or undefined when no review judged it.
 * @param wanted - what a list is narrowed to.
 * @returns whether the turn is among them: `none` wants a turn no review judged, `pending` one whose verdict is not `good` and that nobody confirmed or rejected, and a verdict wants that verdict.
 */
export function isFlywheelTurnReviewLinkWanted(link: FlywheelTurnReviewLink | undefined, wanted: FlywheelReviewLinkFilter): boolean {
  if (wanted === 'none') return link === undefined
  if (link === undefined) return false
  if (wanted === 'pending') return link.verdict !== 'good' && link.confirmState === 'pending'
  return link.verdict === wanted
}
