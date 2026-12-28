/**
 * What a deep review's turn becomes when its job ends without a judgment:
 * the turn's row takes the job's error, in the transaction that ends the job.
 * @module @lyteboat/flywheel-store/review-job-ends
 */

import type { Kysely } from 'kysely'
import type { FlywheelJobTarget } from '@lyteboat/contracts/flywheel'
import type { FlywheelTables } from './flywheel-tables.ts'

/**
 * Mark the turn of a `review` job that ended `failed` or `cancelled`: its row,
 * while still `pending`, becomes `error` with the job's error code. The caller
 * settles the review once its transaction committed.
 * @param trx - the transaction that ends the job.
 * @param target - the job's target.
 * @param errorCode - the code the job ended with.
 * @param now - the time.
 */
export function markFlywheelReviewJobEnded(trx: Kysely<FlywheelTables>, target: Extract<FlywheelJobTarget, { kind: 'review' }>, errorCode: string, now: number): Promise<void> {
  void [trx, target, errorCode, now]
  throw new Error('not implemented')
}
