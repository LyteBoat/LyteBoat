/**
 * The `flywheelStoreJobs` service: the flywheel's job queue. A job is leased
 * to one process at a time; the lease carries a fence, and a write that names
 * an older fence is refused. Deep-review jobs run before reports, reports
 * before scoring jobs; within one kind, the earliest runnable first.
 * @module @lyteboat/flywheel-store/jobs
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { Kysely } from 'kysely'
import { z } from 'zod'
import { FLYWHEEL_JOB_EXPIRED_ERROR_CODE, FLYWHEEL_RATE_TIERS } from '@lyteboat/contracts/flywheel'
import type { FlywheelJob, FlywheelJobClaim, FlywheelJobKind, FlywheelJobStatus, FlywheelJobTarget } from '@lyteboat/contracts/flywheel'
import { assertFlywheelTextFits } from './flywheel-column-lengths.ts'
import type { FlywheelDatabase } from './flywheel-database.ts'
import type { FlywheelTables } from './flywheel-tables.ts'
import { endFlywheelJobAttempt, flywheelJobOf, flywheelJobRow } from './job-rows.ts'
import { sharedFlywheelDatabase } from './shared-flywheel-database.ts'
import { flywheelRateTierFactor, flywheelSettledTokens, liveFlywheelReservations } from './token-budget.ts'

/** What a process asks when it takes a job. */
export interface FlywheelJobClaimRequest {
  workerId: string
  now: number
  /** How long the lease lasts unless renewed. */
  leaseMs: number
  /** Tokens to set aside for the attempt from the job's agent. */
  reserveTokens: number
  /** The agent budgets a claim must fit in: tokens per day (in the agent's time zone) and per minute, before the agent's rate tier. */
  dailyTokenLimit: number
  minuteTokenLimit: number
  /** Only jobs of these agents; absent: any agent. */
  agentIds?: string[]
  /** Only jobs of these kinds; absent: any kind. A process names the kinds it runs, so one it does not run waits for a process that does. */
  kinds?: FlywheelJobKind[]
}

/** How an attempt that stored no evaluation ended. */
export interface FlywheelJobEnd {
  status: Extract<FlywheelJobStatus, 'done' | 'failed' | 'cancelled'>
  now: number
  durationMs: number
  /** Tokens the attempt used, settled against the agent's budget in place of the reservation. */
  usedTokens: number
  errorCode?: string
}

/** How an attempt is put back in the queue. */
export interface FlywheelJobDeferral {
  now: number
  /** The earliest the job runs again. */
  runAfter: number
  usedTokens: number
  errorCode?: string
  /** False when the attempt never started its work (its turn was not in the log yet), so it does not count toward the attempt limit. */
  countsAsAttempt: boolean
}

/** Which jobs a listing covers, newest first. */
export interface FlywheelJobQuery {
  agentId?: string
  kinds?: FlywheelJobKind[]
  statuses?: FlywheelJobStatus[]
  errorCode?: string
  /** Only the jobs queued at or after this time (epoch ms). */
  createdSince?: number
  limit: number
  offset?: number
}

/** The `flywheelStoreJobs` service. */
export interface FlywheelStoreJobs {
  /**
   * Queue jobs, skipping every target that already has one.
   * @param targets - what to work on.
   * @param now - the time; a new job may run at once.
   * @returns how many were queued.
   * @throws with nothing queued, when a target's id is longer than its column holds.
   */
  enqueue(targets: FlywheelJobTarget[], now: number): Promise<number>
  /**
   * Lease the next runnable job in one transaction: a queued job that is due,
   * or a running one whose lease lapsed, of an agent that is enabled, not
   * paused, not blocked, and has the tokens to reserve within both limits.
   * @param request - who asks, the lease, the reservation, and the limits.
   * @returns the lease, or undefined when nothing is runnable within budget.
   */
  claim(request: FlywheelJobClaimRequest): Promise<FlywheelJobClaim | undefined>
  /**
   * Extend a lease. A lease that lapsed is renewed too, as long as no later
   * lease took the job: its reservation, which returned to the agent's budget
   * when it lapsed, counts again, so the agent's reservations can exceed a
   * limit by this one until the attempt ends.
   * @param claim - the lease.
   * @param now - the time.
   * @param leaseMs - how long it lasts from now.
   * @returns the renewed lease, or undefined when a later lease owns the job or the job has ended.
   */
  renew(claim: FlywheelJobClaim, now: number, leaseMs: number): Promise<FlywheelJobClaim | undefined>
  /**
   * End a job that stored no evaluation.
   * @param claim - the lease.
   * @param end - how it ended and what it used.
   * @returns false, with nothing written but the tokens the attempt used, when a later lease owns the job.
   */
  finish(claim: FlywheelJobClaim, end: FlywheelJobEnd): Promise<boolean>
  /**
   * Put a leased job back in the queue to run later.
   * @param claim - the lease.
   * @param deferral - when it runs again, what the attempt used, and whether it counts.
   * @returns false, with nothing written but the tokens the attempt used, when a later lease owns the job.
   */
  defer(claim: FlywheelJobClaim, deferral: FlywheelJobDeferral): Promise<boolean>
  /**
   * Give up, in one transaction, on every job created before `createdBefore`
   * that is still queued, or running under a lease that lapsed: each ends
   * `failed` with the error code {@link FLYWHEEL_JOB_EXPIRED_ERROR_CODE}. A
   * job running under a live lease is left to its attempt.
   * @param request - the creation time jobs must predate, and the time.
   * @returns how many jobs were given up.
   */
  abandon(request: { createdBefore: number; now: number }): Promise<number>
  /**
   * @param query - which jobs.
   * @returns one page and the count of all that match.
   */
  list(query: FlywheelJobQuery): Promise<{ jobs: FlywheelJob[]; total: number }>
  /**
   * @param agentId - one agent's jobs; absent: every agent's.
   * @param created - only the jobs queued from `since` up to, not including, `until` (epoch ms); absent: whenever.
   * @returns how many jobs are in each status, by kind.
   */
  counts(agentId?: string, created?: { since: number; until: number }): Promise<Record<FlywheelJobKind, Record<FlywheelJobStatus, number>>>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelStoreJobs: FlywheelStoreJobs
  }
}

const rateTierSchema = z.enum(FLYWHEEL_RATE_TIERS)

/**
 * The agents whose jobs a claim may take: enabled, not paused, not blocked,
 * and with room for the reservation under both limits. Tokens count as the
 * day's and the minute's settled use plus every live reservation.
 */
async function agentsWithBudget(trx: Kysely<FlywheelTables>, request: FlywheelJobClaimRequest): Promise<string[]> {
  let scorable = trx.selectFrom('flywheel_agents')
    .select(['agent_id', 'time_zone', 'rate_tier', 'budget_day', 'used_tokens', 'budget_minute', 'minute_used_tokens'])
    .where('enabled', '=', 1).where('paused', '=', 0).where('blocked_reason', 'is', null)
  if (request.agentIds !== undefined) {
    if (request.agentIds.length === 0) return []
    scorable = scorable.where('agent_id', 'in', request.agentIds)
  }
  const reserved = await liveFlywheelReservations(trx, request.now)
  return (await scorable.execute()).filter((agent) => {
    const settled = flywheelSettledTokens(agent, request.now)
    const pending = (reserved.get(agent.agent_id) ?? 0) + request.reserveTokens
    return settled.day + pending <= request.dailyTokenLimit
      && settled.minute + pending <= request.minuteTokenLimit * flywheelRateTierFactor(rateTierSchema.parse(agent.rate_tier))
  }).map(agent => agent.agent_id)
}

/** Host service: the flywheel's job queue. */
export default class FlywheelStoreJobsService extends Service implements FlywheelStoreJobs {
  static inject = ['flywheelStore']
  private readonly database: FlywheelDatabase

  constructor(ctx: Context) {
    super(ctx, 'flywheelStoreJobs')
    this.database = sharedFlywheelDatabase(ctx)
  }

  enqueue(targets: FlywheelJobTarget[], now: number): Promise<number> {
    const { datasource } = this.database
    return this.database.handle().transaction().execute(async (trx) => {
      let queued = 0
      for (const [position, target] of targets.entries()) {
        const row = flywheelJobRow(target, now, position)
        assertFlywheelTextFits('flywheel_jobs', row)
        if (await datasource.upsert(trx, { table: 'flywheel_jobs', row, key: ['dedupe_key'], update: [] })) queued++
      }
      return queued
    })
  }

  claim(request: FlywheelJobClaimRequest): Promise<FlywheelJobClaim | undefined> {
    const { now, workerId, reserveTokens } = request
    const leaseUntil = now + request.leaseMs
    return this.database.datasource.claimOne(this.database.handle(), {
      candidate: async (trx) => {
        const agentIds = await agentsWithBudget(trx, request)
        if (agentIds.length === 0 || request.kinds?.length === 0) return undefined
        let runnable = trx.selectFrom('flywheel_jobs').selectAll().where('agent_id', 'in', agentIds)
        if (request.kinds !== undefined) runnable = runnable.where('kind', 'in', request.kinds)
        return runnable
          .where(({ eb, and, or }) => or([
            and([eb('status', '=', 'queued'), eb('run_after', '<=', now)]),
            and([eb('status', '=', 'running'), eb('lease_until', '<=', now)]),
          ]))
          .orderBy('priority').orderBy('run_after').orderBy('created_at').orderBy('id')
      },
      mark: async (trx, row) => {
        const leased = { status: 'running', worker_id: workerId, lease_until: leaseUntil, fence: row.fence + 1, attempts: row.attempts + 1, reserved_tokens: reserveTokens, updated_at: now }
        await trx.updateTable('flywheel_jobs').set(leased).where('id', '=', row.id).execute()
        return { job: flywheelJobOf({ ...row, ...leased }), workerId, fence: leased.fence, leaseUntil, reservedTokens: reserveTokens }
      },
    })
  }

  async renew(claim: FlywheelJobClaim, now: number, leaseMs: number): Promise<FlywheelJobClaim | undefined> {
    const leaseUntil = now + leaseMs
    const renewed = await this.database.handle().transaction().execute(trx => trx.updateTable('flywheel_jobs')
      .set({ lease_until: leaseUntil, updated_at: now })
      .where('id', '=', claim.job.id).where('fence', '=', claim.fence).where('status', '=', 'running')
      .executeTakeFirst())
    return renewed.numUpdatedRows > 0n ? { ...claim, leaseUntil } : undefined
  }

  finish(claim: FlywheelJobClaim, end: FlywheelJobEnd): Promise<boolean> {
    return this.database.handle().transaction().execute(trx => endFlywheelJobAttempt(trx, claim, {
      status: end.status, now: end.now, usedTokens: end.usedTokens, durationMs: end.durationMs,
      ...(end.errorCode === undefined ? {} : { errorCode: end.errorCode }),
    }))
  }

  defer(claim: FlywheelJobClaim, deferral: FlywheelJobDeferral): Promise<boolean> {
    return this.database.handle().transaction().execute(trx => endFlywheelJobAttempt(trx, claim, {
      status: 'queued', now: deferral.now, usedTokens: deferral.usedTokens, runAfter: deferral.runAfter, countsAsAttempt: deferral.countsAsAttempt,
      ...(deferral.errorCode === undefined ? {} : { errorCode: deferral.errorCode }),
    }))
  }

  async abandon(request: { createdBefore: number; now: number }): Promise<number> {
    const { createdBefore, now } = request
    const abandoned = await this.database.handle().transaction().execute(trx => trx.updateTable('flywheel_jobs')
      .set({ status: 'failed', error_code: FLYWHEEL_JOB_EXPIRED_ERROR_CODE, lease_until: null, reserved_tokens: 0, ended_at: now, updated_at: now })
      .where('created_at', '<', createdBefore)
      .where(({ eb, and, or }) => or([
        eb('status', '=', 'queued'),
        and([eb('status', '=', 'running'), eb('lease_until', '<=', now)]),
      ]))
      .executeTakeFirst())
    return Number(abandoned.numUpdatedRows)
  }

  async list(query: FlywheelJobQuery): Promise<{ jobs: FlywheelJob[]; total: number }> {
    // No dialect agrees on an empty `in ()`; no kind or status matches none.
    if (query.kinds?.length === 0 || query.statuses?.length === 0) return { jobs: [], total: 0 }
    let matching = this.database.handle().selectFrom('flywheel_jobs')
    if (query.agentId !== undefined) matching = matching.where('agent_id', '=', query.agentId)
    if (query.kinds !== undefined) matching = matching.where('kind', 'in', query.kinds)
    if (query.statuses !== undefined) matching = matching.where('status', 'in', query.statuses)
    if (query.errorCode !== undefined) matching = matching.where('error_code', '=', query.errorCode)
    if (query.createdSince !== undefined) matching = matching.where('created_at', '>=', query.createdSince)
    const { total } = await matching.select(({ fn }) => fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
    const rows = await matching.selectAll().orderBy('created_at', 'desc').orderBy('id', 'desc').limit(query.limit).offset(query.offset ?? 0).execute()
    return { jobs: rows.map(flywheelJobOf), total: Number(total) }
  }

  async counts(agentId?: string, created?: { since: number; until: number }): Promise<Record<FlywheelJobKind, Record<FlywheelJobStatus, number>>> {
    let grouped = this.database.handle().selectFrom('flywheel_jobs').select(({ fn }) => ['kind', 'status', fn.countAll<number>().as('jobs')]).groupBy(['kind', 'status'])
    if (agentId !== undefined) grouped = grouped.where('agent_id', '=', agentId)
    if (created !== undefined) grouped = grouped.where('created_at', '>=', created.since).where('created_at', '<', created.until)
    const rows = await grouped.execute()
    const jobsOf = (kind: FlywheelJobKind, status: FlywheelJobStatus): number => Number(rows.find(row => row.kind === kind && row.status === status)?.jobs ?? 0)
    const byStatus = (kind: FlywheelJobKind): Record<FlywheelJobStatus, number> => ({
      queued: jobsOf(kind, 'queued'), running: jobsOf(kind, 'running'), done: jobsOf(kind, 'done'), failed: jobsOf(kind, 'failed'), cancelled: jobsOf(kind, 'cancelled'),
    })
    return { evaluate: byStatus('evaluate'), review: byStatus('review'), report: byStatus('report') }
  }
}
