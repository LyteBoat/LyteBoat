/**
 * The status moves a person makes on several issues at once: marking them
 * fixed, verified, or reopened. Which statuses allow which move is the
 * contract's table; the check and the write share one transaction, and one
 * issue outside the allowed statuses refuses the whole batch.
 * @module @lyteboat/flywheel-store/issue-actions
 */

import type { Kysely } from 'kysely'
import { FLYWHEEL_ISSUE_ACTION_STATUSES } from '@lyteboat/contracts/flywheel'
import type { FlywheelIssueAction } from '@lyteboat/contracts/flywheel'
import { assertFlywheelTextFits } from './flywheel-column-lengths.ts'
import type { FlywheelIssuesTable, FlywheelTables } from './flywheel-tables.ts'

/** One move of several issues. */
interface FlywheelIssueMove {
  agentId: string
  issueIds: readonly string[]
  /** The action whose statuses the issues must be in. */
  action: FlywheelIssueAction
  /** The columns every issue takes. */
  columns: Partial<FlywheelIssuesTable>
}

/**
 * Move issues in one transaction.
 * @param db - the database, outside any transaction.
 * @param move - the issues, the action, and the columns they take.
 * @returns how many issues moved; `status_not_allowed`, with nothing written, when the agent does not have one of them or one is in a status the action does not allow.
 * @throws with nothing written, when a text is longer than its column holds.
 */
export async function moveFlywheelIssues(db: Kysely<FlywheelTables>, move: FlywheelIssueMove): Promise<number | 'status_not_allowed'> {
  const issueIds = [...new Set(move.issueIds)]
  const allowed: ReadonlySet<string> = new Set(FLYWHEEL_ISSUE_ACTION_STATUSES[move.action])
  assertFlywheelTextFits('flywheel_issues', move.columns)
  // No dialect agrees on an empty `in ()`; no issue moves none.
  if (issueIds.length === 0) return 0
  return db.transaction().execute(async (trx) => {
    const found = await trx.selectFrom('flywheel_issues').select(['id', 'status']).where('agent_id', '=', move.agentId).where('id', 'in', issueIds).execute()
    if (found.length !== issueIds.length || found.some(issue => !allowed.has(issue.status))) return 'status_not_allowed'
    await trx.updateTable('flywheel_issues').set(move.columns).where('agent_id', '=', move.agentId).where('id', 'in', issueIds).execute()
    return issueIds.length
  })
}
