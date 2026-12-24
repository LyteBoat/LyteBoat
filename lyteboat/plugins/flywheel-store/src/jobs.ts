/**
 * The `flywheelStoreJobs` service: the flywheel's job queue. A job is leased
 * to one process at a time; the lease carries a fence, and a write that names
 * an older fence is refused. Deep-review jobs run before reports, reports
 * before scoring jobs; within one kind, the earliest runnable first.
 * @module @lyteboat/flywheel-store/jobs
 */

import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelJob, FlywheelJobClaim, FlywheelJobKind, FlywheelJobStatus, FlywheelJobTarget } from '@lyteboat/contracts/flywheel'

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
   * @param claim - the lease.
   * @param now - the time.
   * @param leaseMs - how long it lasts from now.
   * @returns the renewed lease, or undefined when a later lease owns the job.
   */
  renew(claim: FlywheelJobClaim, now: number, leaseMs: number): Promise<FlywheelJobClaim | undefined>
  /**
   * End a job that stored no evaluation.
   * @param claim - the lease.
   * @param end - how it ended and what it used.
   * @returns false, with nothing written, when a later lease owns the job.
   */
  finish(claim: FlywheelJobClaim, end: FlywheelJobEnd): Promise<boolean>
  /**
   * Put a leased job back in the queue to run later.
   * @param claim - the lease.
   * @param deferral - when it runs again, what the attempt used, and whether it counts.
   * @returns false, with nothing written, when a later lease owns the job.
   */
  defer(claim: FlywheelJobClaim, deferral: FlywheelJobDeferral): Promise<boolean>
  /**
   * @param query - which jobs.
   * @returns one page and the count of all that match.
   */
  list(query: FlywheelJobQuery): Promise<{ jobs: FlywheelJob[]; total: number }>
  /**
   * @param agentId - one agent's jobs; absent: every agent's.
   * @returns how many jobs are in each status, by kind.
   */
  counts(agentId?: string): Promise<Record<FlywheelJobKind, Record<FlywheelJobStatus, number>>>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelStoreJobs: FlywheelStoreJobs
  }
}

export default class FlywheelStoreJobsService {
  constructor(_ctx: Context) {
    throw new Error('lyteboat flywheel store: not implemented')
  }
}
