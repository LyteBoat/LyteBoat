/**
 * What a deep review's turn becomes when its job ends without a judgment:
 * the turn's row takes the job's error, in the transaction that ends the job.
 * @module @lyteboat/flywheel-store/review-job-ends
 */

import type { Kysely } from 'kysely'
import type { FlywheelJobTarget } from '@lyteboat/contracts/flywheel'
import { assertFlywheelTextFits } from './flywheel-column-lengths.ts'
import type { FlywheelIssuesTable, FlywheelTables } from './flywheel-tables.ts'
import { flywheelIssueId } from './issue-rows.ts'

/**
 * Mark the turn of a `review` job that ended `failed` or `cancelled`: its row,
 * while still `pending`, becomes `error` with the job's error code. A row that
 * already left `pending` (judged, or skipped by the review's cancellation) is
 * left as it is. The caller settles the review once its transaction committed.
 * @param trx - the transaction that ends the job.
 * @param target - the job's target.
 * @param errorCode - the code the job ended with.
 * @param now - the time.
 */
export async function markFlywheelReviewJobEnded(trx: Kysely<FlywheelTables>, target: Extract<FlywheelJobTarget, { kind: 'review' }>, errorCode: string, now: number): Promise<void> {
  const columns: Partial<FlywheelIssuesTable> = {
    judge_status: 'error',
    judge_error_code: errorCode,
    judge_error: `the turn's review job ended without a judgment (${errorCode})`,
    updated_at: now,
  }
  assertFlywheelTextFits('flywheel_issues', columns)
  await trx.updateTable('flywheel_issues')
    .set(columns)
    .where('id', '=', flywheelIssueId(target.reviewId, target))
    .where('agent_id', '=', target.agentId)
    .where('judge_status', '=', 'pending')
    .execute()
}
