/**
 * A deep review's row: how it reads back, how its turns are counted while it
 * runs, and how it ends. A review ends in a statement of its own, after the
 * write that judged a turn committed, so two processes that write its last
 * two turns at once cannot both leave it running.
 * @module @lyteboat/flywheel-store/review-rows
 */

import type { Kysely, Transaction } from 'kysely'
import { z } from 'zod'
import { FLYWHEEL_REVIEW_KINDS, FLYWHEEL_REVIEW_STATUSES, FLYWHEEL_VERDICTS, flywheelReviewScopeSchema, flywheelReviewSummarySchema } from '@lyteboat/contracts/flywheel'
import type { FlywheelReview, FlywheelReviewStatus, FlywheelReviewSummary } from '@lyteboat/contracts/flywheel'
import type { FlywheelReviewsTable, FlywheelTables } from './flywheel-tables.ts'

const kindSchema = z.enum(FLYWHEEL_REVIEW_KINDS)
const statusSchema = z.enum(FLYWHEEL_REVIEW_STATUSES)
const verdictSchema = z.enum(FLYWHEEL_VERDICTS)

function emptySummary(): FlywheelReviewSummary {
  return { turns: 0, judged: 0, errored: 0, verdicts: { good: 0, fair: 0, bad: 0, uncertain: 0 }, modelCalls: 0, usedTokens: 0 }
}

/**
 * Count the turns of reviews in one statement, whatever the number of reviews.
 * @param db - the database or a transaction.
 * @param reviewIds - the reviews.
 * @returns each review's summary as its turns stand now; a review with no turn left has none.
 */
export async function countFlywheelReviewTurns(db: Kysely<FlywheelTables>, reviewIds: string[]): Promise<Map<string, FlywheelReviewSummary>> {
  const summaries = new Map<string, FlywheelReviewSummary>()
  // No dialect agrees on an empty `in ()`.
  if (reviewIds.length === 0) return summaries
  const groups = await db.selectFrom('flywheel_issues')
    .select(({ fn }) => ['review_id', 'judge_status', 'verdict', fn.countAll<number>().as('turns'), fn.sum<number>('model_calls').as('model_calls'), fn.sum<number>('used_tokens').as('used_tokens')])
    .where('review_id', 'in', reviewIds)
    .groupBy(['review_id', 'judge_status', 'verdict'])
    .execute()
  for (const group of groups) {
    const summary = summaries.get(group.review_id) ?? emptySummary()
    const turns = Number(group.turns)
    summary.turns += turns
    summary.modelCalls += Number(group.model_calls)
    summary.usedTokens += Number(group.used_tokens)
    if (group.judge_status === 'error') summary.errored += turns
    if (group.judge_status === 'done') {
      summary.judged += turns
      if (group.verdict !== null) summary.verdicts[verdictSchema.parse(group.verdict)] += turns
    }
    summaries.set(group.review_id, summary)
  }
  return summaries
}

/**
 * @param row - a review's row.
 * @param counted - its turns as they stand now, for a review whose row holds no summary yet; absent when it has no turn.
 * @returns the review.
 * @throws when a column holds what this build's schemas do not know.
 */
export function flywheelReviewOf(row: FlywheelReviewsTable, counted: FlywheelReviewSummary | undefined): FlywheelReview {
  return {
    id: row.id,
    agentId: row.agent_id,
    kind: kindSchema.parse(row.kind),
    name: row.name,
    scope: flywheelReviewScopeSchema.parse(JSON.parse(row.scope)),
    status: statusSchema.parse(row.status),
    summary: row.summary === null ? counted ?? emptySummary() : flywheelReviewSummarySchema.parse(JSON.parse(row.summary)),
    createdBy: row.created_by,
    createdAt: row.created_at,
    ...(row.ended_at === null ? {} : { endedAt: row.ended_at }),
  }
}

/**
 * End a review that is still running and has no turn waiting for its
 * judgment: it takes its end state, its end time, and the summary of its
 * turns. Call it after the transaction that wrote a turn committed.
 * @param db - the database, outside any transaction.
 * @param reviewId - the review.
 * @param now - the time.
 * @returns whether this call ended the review.
 */
export function settleFlywheelReview(db: Kysely<FlywheelTables>, reviewId: string, now: number): Promise<boolean> {
  return db.transaction().execute(trx => endFlywheelReviewWithoutWaitingTurns(trx, reviewId, now, 'completed'))
}

/**
 * End every review that is still running with no turn waiting for its
 * judgment. A process that stopped between the write of a review's last turn
 * and the review's end leaves such a review, and no later write of a turn
 * comes to end it.
 * @param db - the database, outside any transaction.
 * @param now - the time.
 */
export async function settleFlywheelReviewsWithoutWaitingTurns(db: Kysely<FlywheelTables>, now: number): Promise<void> {
  const ended = await db.selectFrom('flywheel_reviews').select('flywheel_reviews.id')
    .where('flywheel_reviews.status', '=', 'running')
    .where(({ not, exists, selectFrom }) => not(exists(selectFrom('flywheel_issues').select('flywheel_issues.id').whereRef('flywheel_issues.review_id', '=', 'flywheel_reviews.id').where('flywheel_issues.judge_status', '=', 'pending'))))
    .execute()
  for (const review of ended) await settleFlywheelReview(db, review.id, now)
}

/**
 * End a running review that has no turn waiting for its judgment, inside the
 * caller's transaction.
 * @param trx - the transaction that left the review without a waiting turn.
 * @param reviewId - the review.
 * @param now - the time.
 * @param endedAs - the state it ends in; `cancelled` for a review a person stopped, whose waiting turns the same transaction set `skipped`.
 * @returns whether this call ended the review.
 */
export async function endFlywheelReviewWithoutWaitingTurns(trx: Transaction<FlywheelTables>, reviewId: string, now: number, endedAs: Exclude<FlywheelReviewStatus, 'running'>): Promise<boolean> {
  const ended = await trx.updateTable('flywheel_reviews')
    .set({ status: endedAs, ended_at: now, updated_at: now })
    .where('id', '=', reviewId)
    .where('status', '=', 'running')
    .where(({ not, exists, selectFrom }) => not(exists(selectFrom('flywheel_issues').select('flywheel_issues.id').where('flywheel_issues.review_id', '=', reviewId).where('flywheel_issues.judge_status', '=', 'pending'))))
    .executeTakeFirst()
  if (ended.numUpdatedRows === 0n) return false
  const summary = (await countFlywheelReviewTurns(trx, [reviewId])).get(reviewId) ?? emptySummary()
  await trx.updateTable('flywheel_reviews').set({ summary: JSON.stringify(summary) }).where('id', '=', reviewId).execute()
  return true
}
