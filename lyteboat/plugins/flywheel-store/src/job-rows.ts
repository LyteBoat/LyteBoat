/**
 * A job's row: how a target becomes one (its dedupe key and its priority),
 * how a row reads back as a job, and how an attempt under a lease ends. Every
 * write that names a lease checks its fence; the tokens an attempt reports
 * are counted whether or not its lease still owns the job, since they were
 * spent either way.
 * @module @lyteboat/flywheel-store/job-rows
 */

import { createHash, randomBytes } from 'node:crypto'
import type { Insertable, Kysely } from 'kysely'
import { z } from 'zod'
import { FLYWHEEL_JOB_KINDS, FLYWHEEL_JOB_STATUSES } from '@lyteboat/contracts/flywheel'
import type { FlywheelJob, FlywheelJobClaim, FlywheelJobKind, FlywheelJobStatus, FlywheelJobTarget } from '@lyteboat/contracts/flywheel'
import type { FlywheelJobsTable, FlywheelTables } from './flywheel-tables.ts'
import { chargeFlywheelTokens } from './token-budget.ts'

/** Deep-review jobs run before reports, reports before scoring jobs. */
const JOB_PRIORITIES: Readonly<Record<FlywheelJobKind, number>> = { review: 0, report: 1, evaluate: 2 }

const jobKindSchema = z.enum(FLYWHEEL_JOB_KINDS)
const jobStatusSchema = z.enum(FLYWHEEL_JOB_STATUSES)

/**
 * @param target - what a job works on.
 * @returns the key no two jobs share: what makes a target unique, as the contract lists it per kind, hashed, since the parts together outgrow an indexable column.
 */
export function flywheelJobDedupeKey(target: FlywheelJobTarget): string {
  const parts: (string | number)[] = target.kind === 'report'
    ? [target.kind, target.agentId, target.day, target.revision]
    : target.kind === 'review'
      ? [target.kind, target.reviewId, target.sessionId, target.turn]
      : [target.kind, target.agentId, target.sessionId, target.turn, ...(target.batch === undefined ? [] : [target.batch])]
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

/**
 * @param target - what a new job works on.
 * @param now - the time; the job may run at once.
 * @param position - the job's place among those queued in the same call.
 * @returns the row of the queued job; ids sort by time and place, so jobs queued together run in the order they were given.
 */
export function flywheelJobRow(target: FlywheelJobTarget, now: number, position: number): Insertable<FlywheelJobsTable> {
  return {
    id: `${now.toString(36).padStart(9, '0')}-${position.toString(36).padStart(5, '0')}-${randomBytes(6).toString('hex')}`,
    dedupe_key: flywheelJobDedupeKey(target),
    kind: target.kind,
    agent_id: target.agentId,
    batch: target.kind === 'evaluate' ? target.batch ?? null : null,
    day: target.kind === 'report' ? target.day : null,
    session_id: target.kind === 'report' ? null : target.sessionId,
    turn: target.kind === 'report' ? null : target.turn,
    review_id: target.kind === 'review' ? target.reviewId : null,
    report_revision: target.kind === 'report' ? target.revision : null,
    status: 'queued',
    priority: JOB_PRIORITIES[target.kind],
    worker_id: null,
    lease_until: null,
    fence: 0,
    attempts: 0,
    run_after: now,
    reserved_tokens: 0,
    used_tokens: 0,
    duration_ms: null,
    error_code: null,
    created_at: now,
    ended_at: null,
    updated_at: now,
  }
}

function jobTargetOf(row: FlywheelJobsTable): FlywheelJobTarget {
  const kind = jobKindSchema.parse(row.kind)
  if (kind === 'report') {
    if (row.day === null || row.report_revision === null) throw new Error(`lyteboat flywheel store: the report job ${row.id} has no day or revision`)
    return { kind, agentId: row.agent_id, day: row.day, revision: row.report_revision }
  }
  if (row.session_id === null || row.turn === null) throw new Error(`lyteboat flywheel store: the ${kind} job ${row.id} names no turn`)
  const turn = { agentId: row.agent_id, sessionId: row.session_id, turn: row.turn }
  if (kind === 'evaluate') return { kind, ...turn, ...(row.batch === null ? {} : { batch: row.batch }) }
  if (row.review_id === null) throw new Error(`lyteboat flywheel store: the review job ${row.id} names no review`)
  return { kind, ...turn, reviewId: row.review_id }
}

/**
 * @param row - a job's row.
 * @returns the job.
 * @throws when the row holds a kind, a status, or a target this build does not know.
 */
export function flywheelJobOf(row: FlywheelJobsTable): FlywheelJob {
  return {
    id: row.id,
    target: jobTargetOf(row),
    status: jobStatusSchema.parse(row.status),
    attempts: row.attempts,
    runAfter: row.run_after,
    createdAt: row.created_at,
    ...(row.ended_at === null ? {} : { endedAt: row.ended_at }),
    ...(row.duration_ms === null ? {} : { durationMs: row.duration_ms }),
    usedTokens: row.used_tokens,
    ...(row.error_code === null ? {} : { errorCode: row.error_code }),
  }
}

/** How an attempt under a lease ends: the job's next state, and what the attempt used. */
interface FlywheelJobAttemptEnd {
  status: Exclude<FlywheelJobStatus, 'running'>
  now: number
  usedTokens: number
  durationMs?: number
  errorCode?: string
  /** For a job put back in the queue: the earliest it runs again, and whether the attempt counts. */
  runAfter?: number
  countsAsAttempt?: boolean
}

/**
 * @param trx - a transaction.
 * @param claim - a lease.
 * @returns whether the lease still owns its job: the job runs under the lease's fence.
 */
export async function isFlywheelJobClaimCurrent(trx: Kysely<FlywheelTables>, claim: FlywheelJobClaim): Promise<boolean> {
  const job = await trx.selectFrom('flywheel_jobs').select(['fence', 'status']).where('id', '=', claim.job.id).executeTakeFirst()
  return job !== undefined && job.status === 'running' && job.fence === claim.fence
}

/**
 * Count what an attempt used against its job and its agent's budget, whoever owns the job now.
 * @param trx - a transaction.
 * @param claim - the attempt's lease.
 * @param usedTokens - what it used.
 * @param now - when it reports them.
 */
export async function chargeFlywheelJobAttempt(trx: Kysely<FlywheelTables>, claim: FlywheelJobClaim, usedTokens: number, now: number): Promise<void> {
  if (usedTokens <= 0) return
  await trx.updateTable('flywheel_jobs').set(({ eb }) => ({ used_tokens: eb('used_tokens', '+', usedTokens) })).where('id', '=', claim.job.id).execute()
  await chargeFlywheelTokens(trx, claim.job.target.agentId, usedTokens, now)
}

/**
 * End an attempt in the caller's transaction: its tokens are counted, and
 * when its lease still owns the job, the job takes its next state and gives
 * its reservation back.
 * @param trx - a transaction.
 * @param claim - the attempt's lease.
 * @param end - the job's next state and what the attempt used.
 * @returns false, with the job's state untouched, when a later lease owns the job.
 */
export async function endFlywheelJobAttempt(trx: Kysely<FlywheelTables>, claim: FlywheelJobClaim, end: FlywheelJobAttemptEnd): Promise<boolean> {
  await chargeFlywheelJobAttempt(trx, claim, end.usedTokens, end.now)
  if (!await isFlywheelJobClaimCurrent(trx, claim)) return false
  const queuedAgain = end.status === 'queued'
  await trx.updateTable('flywheel_jobs')
    .set(({ eb }) => ({
      status: end.status,
      worker_id: queuedAgain ? null : claim.workerId,
      lease_until: null,
      reserved_tokens: 0,
      attempts: eb('attempts', '-', queuedAgain && end.countsAsAttempt === false ? 1 : 0),
      ...(end.runAfter === undefined ? {} : { run_after: end.runAfter }),
      ...(end.durationMs === undefined ? {} : { duration_ms: end.durationMs }),
      error_code: end.errorCode ?? null,
      ended_at: queuedAgain ? null : end.now,
      updated_at: end.now,
    }))
    .where('id', '=', claim.job.id)
    .execute()
  return true
}
