/**
 * What an issue's eval case draft becomes when its job ends without a draft:
 * the issue's draft takes the job's error, in the transaction that ends the
 * job.
 * @module @lyteboat/flywheel-store/draft-job-ends
 */

import type { Kysely } from 'kysely'
import { flywheelCaseDraftStateSchema } from '@lyteboat/contracts/flywheel'
import type { FlywheelCaseDraftState, FlywheelJobTarget } from '@lyteboat/contracts/flywheel'
import type { FlywheelTables } from './flywheel-tables.ts'
import { flywheelIssueId } from './issue-rows.ts'

/**
 * Mark the issue of a `draft` job that ended `failed` or `cancelled`: its
 * draft, while still `queued`, becomes `failed` with the job's error code.
 * @param trx - the transaction that ends the job.
 * @param target - the job's target.
 * @param errorCode - the code the job ended with.
 * @param now - the time.
 */
export async function markFlywheelDraftJobEnded(trx: Kysely<FlywheelTables>, target: Extract<FlywheelJobTarget, { kind: 'draft' }>, errorCode: string, now: number): Promise<void> {
  const issueId = flywheelIssueId(target.reviewId, target)
  const issue = await trx.selectFrom('flywheel_issues').select('case_draft').where('id', '=', issueId).where('agent_id', '=', target.agentId).executeTakeFirst()
  if (issue === undefined || issue.case_draft === null) return
  if (flywheelCaseDraftStateSchema.parse(JSON.parse(issue.case_draft)).status !== 'queued') return
  const failedState: FlywheelCaseDraftState = { status: 'failed', errorCode }
  await trx.updateTable('flywheel_issues').set({ case_draft: JSON.stringify(failedState), updated_at: now }).where('id', '=', issueId).execute()
}
