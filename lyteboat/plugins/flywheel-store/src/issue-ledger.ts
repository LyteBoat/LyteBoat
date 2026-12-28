/**
 * The issue ledger over the review turns' rows: which rows are a person's to
 * act on, how many the ledger holds in each status, and which row stands for
 * a turn that was reviewed more than once. A review turn is a ledger row when
 * it is past `open` (a person decided about it), or `open` with a verdict
 * that asks for a decision; a turn judged `good`, and one never judged, is
 * a row of its review only.
 * @module @lyteboat/flywheel-store/issue-ledger
 */

import type { ExpressionBuilder, Kysely } from 'kysely'
import { z } from 'zod'
import { FLYWHEEL_ISSUE_STATUSES } from '@lyteboat/contracts/flywheel'
import type { FlywheelIssueStatus, FlywheelVerdict } from '@lyteboat/contracts/flywheel'
import type { FlywheelIssuesTable, FlywheelTables } from './flywheel-tables.ts'
import { compareFlywheelText } from './insight-text-order.ts'

const statusSchema = z.enum(FLYWHEEL_ISSUE_STATUSES)

/** The verdicts that make an `open` review turn an issue: every one but `good`. */
const ISSUE_VERDICTS: readonly FlywheelVerdict[] = ['bad', 'fair', 'uncertain']

/**
 * @param builder - an expression builder on the review turns' table.
 * @returns the condition of a ledger row, the `dismissed` ones included: a listing of the ledger proper leaves those out by status.
 */
export function isFlywheelLedgerRow({ eb, or }: ExpressionBuilder<FlywheelTables, 'flywheel_issues'>) {
  return or([eb('status', '<>', 'open'), eb('verdict', 'in', ISSUE_VERDICTS)])
}

/**
 * @param db - the database or a transaction.
 * @param agentId - the agent.
 * @returns how many ledger rows the agent has in each status, in one statement.
 * @throws when a row holds a status this build does not know.
 */
export async function countFlywheelIssuesByStatus(db: Kysely<FlywheelTables>, agentId: string): Promise<Record<FlywheelIssueStatus, number>> {
  const groups = await db.selectFrom('flywheel_issues')
    .select(({ fn }) => ['status', fn.countAll<number>().as('issues')])
    .where('agent_id', '=', agentId).where(isFlywheelLedgerRow)
    .groupBy('status')
    .execute()
  const counts: Record<FlywheelIssueStatus, number> = { open: 0, confirmed: 0, converted: 0, fixed: 0, verified: 0, reopened: 0, dismissed: 0 }
  for (const group of groups) counts[statusSchema.parse(group.status)] = Number(group.issues)
  return counts
}

/**
 * The order of one turn's judged rows, which every reading of a turn's
 * latest review shares: the row judged later counts, and of rows judged at
 * the same time the one with the greater id.
 * @param left - a row with a verdict.
 * @param right - another row with a verdict, of the same turn.
 * @returns below zero when `right` is the later judgment, above zero when `left` is.
 */
export function compareFlywheelJudgedIssueRows(left: Pick<FlywheelIssuesTable, 'id' | 'judged_at'>, right: Pick<FlywheelIssuesTable, 'id' | 'judged_at'>): number {
  return Number(left.judged_at ?? 0) - Number(right.judged_at ?? 0) || compareFlywheelText(left.id, right.id)
}

/** Whether `candidate` stands for its turn before `kept`: a row with a verdict before one without, then the one judged, or else written, later. */
function standsBefore(candidate: FlywheelIssuesTable, kept: FlywheelIssuesTable): boolean {
  if ((candidate.verdict === null) !== (kept.verdict === null)) return candidate.verdict !== null
  if (candidate.verdict !== null) return compareFlywheelJudgedIssueRows(candidate, kept) > 0
  return candidate.updated_at === kept.updated_at ? candidate.id > kept.id : candidate.updated_at > kept.updated_at
}

/**
 * @param rows - review turns' rows, of any number of reviews.
 * @returns of each turn the one row that stands for it, in the order given: the row of the latest review that judged the turn, and where none did, the row written last.
 */
export function latestFlywheelIssueRowPerTurn(rows: readonly FlywheelIssuesTable[]): FlywheelIssuesTable[] {
  const latest = new Map<string, FlywheelIssuesTable>()
  const turnOf = (row: FlywheelIssuesTable): string => JSON.stringify([row.session_id, row.turn])
  for (const row of rows) {
    const kept = latest.get(turnOf(row))
    if (kept === undefined || standsBefore(row, kept)) latest.set(turnOf(row), row)
  }
  return rows.filter(row => latest.get(turnOf(row)) === row)
}
