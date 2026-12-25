/**
 * The `flywheelStoreReports` service: each agent's daily reports. A day has
 * any number of attempts, numbered from 1; an attempt is `pending` from the
 * moment it is asked for, and ends `completed` or `failed`. Asking for an
 * attempt queues its `report` job in the same transaction, and ending one
 * ends that job under its lease, so a report and its job never disagree. A
 * pending attempt whose job is no longer queued or running reads as failed.
 * @module @lyteboat/flywheel-store/reports
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { FlywheelDailyReport, FlywheelDailyReportCoverage, FlywheelDailyReportReference, FlywheelDailyReportSample, FlywheelJobClaim } from '@lyteboat/contracts/flywheel'
import type { FlywheelDatabase } from './flywheel-database.ts'
import { sharedFlywheelDatabase } from './shared-flywheel-database.ts'

/** What one day's reports read as. */
export interface FlywheelDailyReportReading {
  /** The newest completed attempt. */
  report?: FlywheelDailyReport
  /** A turn `report` quotes was judged again after the report read it. */
  outdated: boolean
  /** The newest attempt, when it is newer than `report` and pending or failed. */
  attempt?: FlywheelDailyReport
  /** The newest attempt's revision; 0 when the day has none. */
  latestRevision: number
}

/** Which attempt to start. */
export interface FlywheelDailyReportRequest {
  agentId: string
  /** `YYYY-MM-DD` in the agent's time zone. */
  day: string
  /** The day's newest revision as the asker last read it: 0 to start the day's first attempt. */
  expectedRevision: number
  now: number
}

/**
 * Whether an attempt was started. `stale_revision`: the day's newest revision
 * is not the one expected; `pending`: the newest attempt has not ended.
 */
export type FlywheelDailyReportStart =
  | { ok: true; revision: number }
  | { ok: false; reason: 'stale_revision' | 'pending'; latestRevision: number }

/** How an attempt ended, with what its job is charged. */
export type FlywheelDailyReportEnd = { now: number; durationMs: number; usedTokens: number } & (
  | { status: 'completed'; markdown: string; references: FlywheelDailyReportReference[]; coverage: FlywheelDailyReportCoverage }
  | { status: 'failed'; /** Why, for a person; cut to what the column holds. */ error: string; /** The job's error code. */ errorCode: string }
)

/** The `flywheelStoreReports` service. */
export interface FlywheelStoreReports {
  /**
   * @param agentId - the agent.
   * @param day - the day.
   * @returns the day's newest completed report and the attempt after it; a report past its retention has no text and no references.
   */
  read(agentId: string, day: string): Promise<FlywheelDailyReportReading>
  /**
   * Start the day's next attempt: its row, `pending`, and its `report` job,
   * in one transaction.
   * @param request - the agent, the day, and the revision the asker expects to be the newest.
   * @returns the new attempt's revision, or why none was started; nothing is written when none was.
   */
  begin(request: FlywheelDailyReportRequest): Promise<FlywheelDailyReportStart>
  /**
   * End the attempt a `report` job's lease is for, and the job with it
   * (`done` or `failed`), in one transaction.
   * @param claim - the lease on the attempt's job.
   * @param end - the report, or why there is none.
   * @returns false when a later lease owns the job: the attempt is left as it is, and the tokens are still charged.
   */
  finish(claim: FlywheelJobClaim, end: FlywheelDailyReportEnd): Promise<boolean>
  /**
   * The judged turns a report of the day may quote, the most telling first:
   * a turn that lost context, then one that asked for clarification, then a
   * new demand, then the lowest scores. Each carries its quote mark, `Q1`
   * onward in that order. Turns whose long text is purged are left out.
   * @param agentId - the agent.
   * @param day - the day.
   * @param limit - at most this many.
   * @returns the samples.
   */
  samples(agentId: string, day: string, limit: number): Promise<FlywheelDailyReportSample[]>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelStoreReports: FlywheelStoreReports
  }
}

/** Host service: the daily reports. */
export default class FlywheelStoreReportsService extends Service implements FlywheelStoreReports {
  static inject = ['flywheelStore']
  protected readonly database: FlywheelDatabase

  constructor(ctx: Context) {
    super(ctx, 'flywheelStoreReports')
    this.database = sharedFlywheelDatabase(ctx)
  }

  read(_agentId: string, _day: string): Promise<FlywheelDailyReportReading> {
    throw new Error('not implemented')
  }

  begin(_request: FlywheelDailyReportRequest): Promise<FlywheelDailyReportStart> {
    throw new Error('not implemented')
  }

  finish(_claim: FlywheelJobClaim, _end: FlywheelDailyReportEnd): Promise<boolean> {
    throw new Error('not implemented')
  }

  samples(_agentId: string, _day: string, _limit: number): Promise<FlywheelDailyReportSample[]> {
    throw new Error('not implemented')
  }
}
