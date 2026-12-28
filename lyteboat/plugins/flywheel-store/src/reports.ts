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
import type { FlywheelDailyReport, FlywheelDailyReportCoverage, FlywheelDailyReportReference, FlywheelDailyReportSample, FlywheelDailyReportStamp, FlywheelJobClaim } from '@lyteboat/contracts/flywheel'
import type { Kysely } from 'kysely'
import { flywheelDailyReportOf, type FlywheelDailyReportGivenUp } from './daily-report-rows.ts'
import { readFlywheelDailyReportSamples } from './daily-report-samples.ts'
import { FLYWHEEL_COLUMN_LENGTHS, assertFlywheelTextFits } from './flywheel-column-lengths.ts'
import type { FlywheelDatabase } from './flywheel-database.ts'
import type { FlywheelDailyReportsTable, FlywheelTables } from './flywheel-tables.ts'
import { chargeFlywheelJobAttempt, endFlywheelJobAttempt, flywheelJobDedupeKey, flywheelJobRow, isFlywheelJobClaimCurrent } from './job-rows.ts'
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
  | { status: 'completed'; markdown: string; references: FlywheelDailyReportReference[]; coverage: FlywheelDailyReportCoverage; stamp: FlywheelDailyReportStamp }
  | { status: 'failed'; /** Why, for a person; cut to what the column holds. */ error: string; /** The job's error code. */ errorCode: string }
)

/** The `flywheelStoreReports` service. */
export interface FlywheelStoreReports {
  /**
   * @param agentId - the agent.
   * @param day - the day.
   * @returns the day's newest completed report and the attempt after it; a report past its retention has no text and no references, and a failed attempt past it no reason.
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

/** The job statuses under which an attempt's job may still write its report. */
const UNENDED_JOB_STATUSES: ReadonlySet<string> = new Set(['queued', 'running'])

function newestAttemptRow(db: Kysely<FlywheelTables>, agentId: string, day: string): Promise<FlywheelDailyReportsTable | undefined> {
  return db.selectFrom('flywheel_daily_reports').selectAll().where('agent_id', '=', agentId).where('day', '=', day).orderBy('revision', 'desc').limit(1).executeTakeFirst()
}

/** @returns undefined while the pending attempt's job is queued or running; otherwise how the job ended, or that its row is gone. */
async function givenUpOf(db: Kysely<FlywheelTables>, attempt: FlywheelDailyReportsTable): Promise<FlywheelDailyReportGivenUp | undefined> {
  const job = await db.selectFrom('flywheel_jobs').select(['status', 'ended_at', 'error_code'])
    .where('dedupe_key', '=', flywheelJobDedupeKey({ kind: 'report', agentId: attempt.agent_id, day: attempt.day, revision: attempt.revision }))
    .executeTakeFirst()
  if (job === undefined) return {}
  if (UNENDED_JOB_STATUSES.has(job.status)) return undefined
  return { ...(job.ended_at === null ? {} : { endedAt: job.ended_at }), ...(job.error_code === null ? {} : { errorCode: job.error_code }) }
}

/** Host service: the daily reports. */
export default class FlywheelStoreReportsService extends Service implements FlywheelStoreReports {
  static inject = ['flywheelStore']
  private readonly database: FlywheelDatabase

  constructor(ctx: Context) {
    super(ctx, 'flywheelStoreReports')
    this.database = sharedFlywheelDatabase(ctx)
  }

  async read(agentId: string, day: string): Promise<FlywheelDailyReportReading> {
    const db = this.database.handle()
    const newest = await newestAttemptRow(db, agentId, day)
    if (newest === undefined) return { outdated: false, latestRevision: 0 }
    const completed = newest.status === 'completed'
      ? newest
      : await db.selectFrom('flywheel_daily_reports').selectAll().where('agent_id', '=', agentId).where('day', '=', day).where('status', '=', 'completed').orderBy('revision', 'desc').limit(1).executeTakeFirst()
    const report = completed === undefined ? undefined : flywheelDailyReportOf(completed)
    const attempt = newest === completed ? undefined : flywheelDailyReportOf(newest, newest.status === 'pending' ? await givenUpOf(db, newest) : undefined)
    return {
      ...(report === undefined ? {} : { report }),
      outdated: report !== undefined && await this.isOutdated(report),
      ...(attempt === undefined ? {} : { attempt }),
      latestRevision: newest.revision,
    }
  }

  begin(request: FlywheelDailyReportRequest): Promise<FlywheelDailyReportStart> {
    const { agentId, day, now } = request
    const { datasource } = this.database
    return this.database.handle().transaction().execute(async (trx): Promise<FlywheelDailyReportStart> => {
      const newest = await newestAttemptRow(trx, agentId, day)
      const latestRevision = newest?.revision ?? 0
      if (request.expectedRevision !== latestRevision) return { ok: false, reason: 'stale_revision', latestRevision }
      if (newest?.status === 'pending' && await givenUpOf(trx, newest) === undefined) return { ok: false, reason: 'pending', latestRevision }
      const revision = latestRevision + 1
      const row: FlywheelDailyReportsTable = { agent_id: agentId, day, revision, status: 'pending', error: null, error_code: null, markdown: null, quotes: null, coverage: null, model: null, prompt_version: null, created_at: now, generated_at: null }
      const job = flywheelJobRow({ kind: 'report', agentId, day, revision }, now, 0)
      assertFlywheelTextFits('flywheel_daily_reports', row)
      assertFlywheelTextFits('flywheel_jobs', job)
      // A dialect that lets two transactions read the same newest revision has the primary key refuse the second insert.
      if (!await datasource.upsert(trx, { table: 'flywheel_daily_reports', row, key: ['agent_id', 'day', 'revision'], update: [] })) return { ok: false, reason: 'pending', latestRevision: revision }
      await datasource.upsert(trx, { table: 'flywheel_jobs', row: job, key: ['dedupe_key'], update: [] })
      return { ok: true, revision }
    })
  }

  async finish(claim: FlywheelJobClaim, end: FlywheelDailyReportEnd): Promise<boolean> {
    const { target } = claim.job
    if (target.kind !== 'report') throw new Error(`lyteboat flywheel store: job ${claim.job.id} is a ${target.kind} job; only a report job ends a daily report`)
    const { now, usedTokens, durationMs } = end
    const ended = end.status === 'completed'
      ? { status: end.status, markdown: end.markdown, quotes: JSON.stringify(end.references), coverage: JSON.stringify(end.coverage), model: end.stamp.model ?? null, prompt_version: end.stamp.promptVersion, generated_at: now }
      // By code point: a cut inside a surrogate pair would store half a character.
      : { status: end.status, error: Array.from(end.error).slice(0, FLYWHEEL_COLUMN_LENGTHS.flywheel_daily_reports.error).join(''), error_code: end.errorCode, generated_at: now }
    return this.database.handle().transaction().execute(async (trx) => {
      if (!await isFlywheelJobClaimCurrent(trx, claim)) {
        await chargeFlywheelJobAttempt(trx, claim, usedTokens, now)
        return false
      }
      assertFlywheelTextFits('flywheel_daily_reports', ended)
      await trx.updateTable('flywheel_daily_reports').set(ended).where('agent_id', '=', target.agentId).where('day', '=', target.day).where('revision', '=', target.revision).execute()
      return endFlywheelJobAttempt(trx, claim, end.status === 'completed' ? { status: 'done', now, usedTokens, durationMs } : { status: 'failed', now, usedTokens, durationMs, errorCode: end.errorCode })
    })
  }

  samples(agentId: string, day: string, limit: number): Promise<FlywheelDailyReportSample[]> {
    return readFlywheelDailyReportSamples(this.database.handle(), agentId, day, limit)
  }

  /** Whether a turn the report quotes has another judging now than the one the report read. */
  private async isOutdated(report: FlywheelDailyReport): Promise<boolean> {
    if (report.references.length === 0) return false
    const judged = await this.database.handle().selectFrom('flywheel_turn_evaluations').select(['id', 'revision'])
      .where('agent_id', '=', report.agentId).where('id', 'in', report.references.map(reference => reference.evaluationId))
      .execute()
    const revisions = new Map(judged.map(row => [row.id, row.revision]))
    return report.references.some(reference => revisions.get(reference.evaluationId) !== reference.evaluationRevision)
  }
}
