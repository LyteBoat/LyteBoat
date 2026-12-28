/**
 * @lyteboat/flywheel-store — the flywheel's tables, behind eight services:
 * `flywheelStore` (this module: judged turns), `flywheelStoreAgents`
 * (`./agents`: each agent's scoring state, capabilities, and token budget),
 * `flywheelStoreJobs` (`./jobs`: the job queue), `flywheelStoreInsight`
 * (`./insight`: the statistics over a span of days),
 * `flywheelStoreReports` (`./reports`: the daily reports),
 * `flywheelStoreReviews` (`./reviews`: the deep reviews),
 * `flywheelStoreIssues` (`./issues`: the issue ledger), and
 * `flywheelStoreCases` (`./cases`: the eval case drafts and case links of
 * issues). Every query on the
 * flywheel's tables is in this package; table types do not leave it. Every
 * write is one transaction, and no method calls a model or reads a file.
 * @module @lyteboat/flywheel-store
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { FlywheelDayRange, FlywheelEvaluationRecord, FlywheelIssueStatus, FlywheelJobClaim, FlywheelStoredEvaluation, FlywheelTurnFilter, FlywheelTurnRef, FlywheelTurnReviewLink, FlywheelVerdict } from '@lyteboat/contracts/flywheel'
import type {} from '@lyteboat/datasource-sql'
import { FlywheelDatabase, flywheelDatabase } from './flywheel-database.ts'
import { FLYWHEEL_TABLES_OWNER, flywheelMigrations } from './flywheel-migrations.ts'
import { flywheelDayOf } from './flywheel-day.ts'
import type { FlywheelTurnEvidenceTable } from './flywheel-tables.ts'
import { chargeFlywheelJobAttempt, endFlywheelJobAttempt, isFlywheelJobClaimCurrent } from './job-rows.ts'
import { readFlywheelListedEvaluationRows } from './turn-evaluation-listing.ts'
import { flywheelEvaluationId, storedFlywheelEvaluationOf, writeFlywheelEvaluation } from './turn-evaluation-rows.ts'
import { readFlywheelTurnReviewLinks } from './turn-review-links.ts'

/** Whether this process can use the flywheel's tables, and why not. */
export type FlywheelStoreAvailability =
  | {
    available: true
    /** The last migration applied. */
    schemaVersion: string
    /** The IANA time zone the database's days are cut in: every agent's, and this process's. */
    timeZone: string
  }
  | {
    available: false
    /**
     * `missing` (no database yet: no scoring process ever ran), `older` (the
     * tables predate this build and this process does not migrate), `newer`
     * (a later build migrated them), `read_only` (the database cannot be
     * written), `time_zone` (its days are cut in another time zone than this
     * process is configured for).
     */
    reason: 'missing' | 'older' | 'newer' | 'read_only' | 'time_zone'
    message: string
  }

/** Which evaluations a listing covers. */
export interface FlywheelEvaluationQuery {
  agentId: string
  /** Only turns asked at or after this time, and before `until` (epoch ms). */
  since?: number
  until?: number
  /** Only turns of these days, both included, in the agent's time zone. */
  days?: FlywheelDayRange
  sessionId?: string
  verdicts?: FlywheelVerdict[]
  capabilityId?: string
  /** The conditions a list of judged turns shares with the statistics; a turn must meet all that are given. A filter narrows the turns of `days`, which it needs. */
  filter?: FlywheelTurnFilter
  /** Newest question first (`asked`, the default), or lowest score first with the turns that have no score that counts last (`score`). */
  order?: 'asked' | 'score'
  /** Page size and how many to skip. */
  limit: number
  offset?: number
  /** Read each evaluation's long text too. */
  withEvidence?: boolean
  /** Read each evaluation's latest judged review turn too. */
  withReviews?: true
}

/** One page of evaluations, and what all that match add up to. */
export interface FlywheelEvaluationPage {
  /** The page; `review` is the turn's latest judged review turn, read only when the query asks for reviews. */
  evaluations: (FlywheelStoredEvaluation & { review?: FlywheelTurnReviewLink })[]
  /** How many match. */
  total: number
  /** How many of them have a score that counts, and the sum of those scores. */
  scored: number
  scoreSum: number
}

/** How a judged turn is written. */
export interface FlywheelEvaluationWrite {
  /** The lease the judging was made under; absent for a judging made outside the queue. */
  claim?: FlywheelJobClaim
  now: number
  /** How long the attempt ran, for the job. */
  durationMs?: number
}

/** What one purge removed. */
export interface FlywheelPurgeCounts {
  evidence: number
  jobs: number
  /** Daily report attempts whose text and quotes, or failure reason, were cleared; the rows stay. */
  reports: number
  /** Review turns whose question, judgment, and eval case draft were cleared; the rows stay. */
  issues: number
}

/** The `flywheelStore` service. */
export interface FlywheelStore {
  /** @returns whether the tables are usable by this process; a process that migrates never sees `older`. */
  availability(): FlywheelStoreAvailability
  /**
   * Create the database and migrate the flywheel's tables to this build, as a
   * process configured with `migrate: true` does when it mounts; from then on
   * this process is one that migrates. A composition's runner calls it for
   * the invocations that write, so the choice is not a row's config.
   * @returns the availability it found: `newer` or `read_only` when the tables cannot be brought up.
   * @throws when a migration fails, or the database records another time zone than this process is configured for.
   */
  migrate(): Promise<FlywheelStoreAvailability>
  /**
   * Store one judged turn in one transaction: its evaluation row (replacing
   * the turn's earlier one, with the next revision), its long text, the
   * capability its new demand is counted under, the prior capability and the
   * clarification outcome of this turn and of the session's judged turns
   * around it, and, under a claim, the job's end with the judging's token use
   * settled against the agent's budget. Of two judgings of one turn the one
   * written later stays, whichever was made later.
   * @param record - the turn and its judging.
   * @param write - the lease, the time, and the attempt's duration.
   * @returns false, with nothing written but the tokens the judging used, when the claim's fence is no longer the job's.
   * @throws with nothing written, when a value of the turn or its judging is longer than its column holds.
   */
  recordEvaluation(record: FlywheelEvaluationRecord, write: FlywheelEvaluationWrite): Promise<boolean>
  /**
   * @param query - which evaluations.
   * @returns one page, and the count and scores of all that match.
   * @throws when the query has a filter and no span of days.
   */
  listEvaluations(query: FlywheelEvaluationQuery): Promise<FlywheelEvaluationPage>
  /**
   * @param turn - the turn.
   * @returns its current evaluation with its long text, or undefined when it was never judged.
   */
  readEvaluation(turn: FlywheelTurnRef): Promise<FlywheelStoredEvaluation | undefined>
  /**
   * Remove what outlived its retention: evaluations' long text, ended jobs,
   * daily reports' text, quotes, and failure reasons, and review turns'
   * question, judgment, and eval case draft; the evaluation rows stay, and so
   * do each report's day, revision, and coverage. A report's retention counts
   * from the end of the day it is about, whenever it was written, so its text
   * does not outlive the long text of the turns it quotes. A review turn's
   * counts from when its turn was asked; an issue a person confirmed keeps
   * its long text until it is fixed, and what a person wrote always stays.
   * @param now - the time (epoch ms).
   * @param retentionDays - how many days long text is kept.
   * @returns how many rows of each table were removed or cleared.
   */
  purgeExpired(now: number, retentionDays: number): Promise<FlywheelPurgeCounts>
  /** @returns the DDL of the flywheel's tables, for a database account that may not create them; it reads no database. */
  exportDdl(): Promise<string>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelStore: FlywheelStore
  }
}

export interface Config {
  /** Whether this process creates the database and migrates the flywheel's tables when it mounts; default false. A process that decides later calls the service's `migrate()`. */
  migrate?: boolean
  /** The IANA time zone days are cut in; the database records it, and a process configured for another cannot use the tables. Default `Asia/Shanghai`. */
  timeZone?: string
  /** How often a process that does not migrate reads again whether the tables are usable; default 5000. */
  probeIntervalMs?: number
}

const DEFAULT_TIME_ZONE = 'Asia/Shanghai'
const DEFAULT_PROBE_INTERVAL_MS = 5000

const Config: z<Config> = z.object({
  migrate: z.boolean().default(false),
  timeZone: z.string().default(DEFAULT_TIME_ZONE),
  probeIntervalMs: z.natural().min(100).default(DEFAULT_PROBE_INTERVAL_MS),
})

/** The statuses of an issue a person confirmed and nobody fixed yet: its long text outlives the retention. */
const ISSUE_STATUSES_KEPT_WHOLE: readonly FlywheelIssueStatus[] = ['confirmed', 'converted', 'reopened']

/** Host service: the judged turns, and the database handle the package's other services share. */
export default class FlywheelStoreService extends Service implements FlywheelStore {
  static inject = ['datasourceSql']
  // The loader applies a class plugin's static Config, not the module's.
  static Config = Config
  /** The handle the package's other services share; they reach it through this key, which the package does not export. */
  readonly [flywheelDatabase]: FlywheelDatabase

  constructor(ctx: Context, private readonly flywheelStoreConfig: Config = {}) {
    super(ctx, 'flywheelStore')
    const timeZone = flywheelStoreConfig.timeZone ?? DEFAULT_TIME_ZONE
    // An unknown time zone fails here, at load, and not at the first judged turn.
    flywheelDayOf(0, timeZone)
    this[flywheelDatabase] = new FlywheelDatabase(ctx.datasourceSql, timeZone)
  }

  async [Service.init](): Promise<void> {
    const database = this[flywheelDatabase]
    if (this.flywheelStoreConfig.migrate === true) {
      await database.bringUp()
      return
    }
    await database.probe()
    this.ctx.effect(() => {
      const probing = setInterval(() => {
        // A process that migrates has brought the tables up; only the others wait for one that does.
        if (database.migrates) return
        database.probe().catch((error: unknown) => { this.ctx.logger.warn(`lyteboat flywheel store: reading the tables' state failed: ${String(error)}`) })
      }, this.flywheelStoreConfig.probeIntervalMs ?? DEFAULT_PROBE_INTERVAL_MS)
      probing.unref()
      return () => { clearInterval(probing) }
    }, 'flywheel-store: availability probe')
  }

  availability(): FlywheelStoreAvailability {
    return this[flywheelDatabase].availability
  }

  migrate(): Promise<FlywheelStoreAvailability> {
    return this[flywheelDatabase].bringUp()
  }

  recordEvaluation(record: FlywheelEvaluationRecord, write: FlywheelEvaluationWrite): Promise<boolean> {
    const database = this[flywheelDatabase]
    const { claim, now } = write
    const { usedTokens } = record.judging
    return database.handle().transaction().execute(async (trx) => {
      if (claim !== undefined && !await isFlywheelJobClaimCurrent(trx, claim)) {
        await chargeFlywheelJobAttempt(trx, claim, usedTokens, now)
        return false
      }
      await writeFlywheelEvaluation(trx, database.datasource, record, { now, timeZone: database.timeZone })
      if (claim !== undefined) await endFlywheelJobAttempt(trx, claim, { status: 'done', now, usedTokens, ...(write.durationMs === undefined ? {} : { durationMs: write.durationMs }) })
      return true
    })
  }

  async listEvaluations(query: FlywheelEvaluationQuery): Promise<FlywheelEvaluationPage> {
    // No dialect agrees on an empty `in ()`; no verdict matches none.
    if (query.verdicts?.length === 0) return { evaluations: [], total: 0, scored: 0, scoreSum: 0 }
    const db = this[flywheelDatabase].handle()
    const { rows, total, scored, scoreSum, reviews: agentReviews } = await readFlywheelListedEvaluationRows(db, query)
    const evidence = new Map<string, FlywheelTurnEvidenceTable>()
    if (query.withEvidence === true && rows.length > 0) {
      const kept = await db.selectFrom('flywheel_turn_evidence').selectAll().where('evaluation_id', 'in', rows.map(row => row.id)).execute()
      for (const row of kept) evidence.set(row.evaluation_id, row)
    }
    const reviews = query.withReviews === true
      ? agentReviews ?? await readFlywheelTurnReviewLinks(db, query.agentId, [...new Set(rows.map(row => row.session_id))])
      : undefined
    const evaluations = rows.map((row) => {
      const review = reviews?.get(row.id)
      return { ...storedFlywheelEvaluationOf(row, evidence.get(row.id)), ...(review === undefined ? {} : { review }) }
    })
    return { evaluations, total, scored, scoreSum }
  }

  async readEvaluation(turn: FlywheelTurnRef): Promise<FlywheelStoredEvaluation | undefined> {
    const db = this[flywheelDatabase].handle()
    const id = flywheelEvaluationId(turn)
    const row = await db.selectFrom('flywheel_turn_evaluations').selectAll().where('id', '=', id).executeTakeFirst()
    if (row === undefined) return undefined
    const evidence = await db.selectFrom('flywheel_turn_evidence').selectAll().where('evaluation_id', '=', id).executeTakeFirst()
    return storedFlywheelEvaluationOf(row, evidence)
  }

  exportDdl(): Promise<string> {
    return this.ctx.datasourceSql.exportDdl(FLYWHEEL_TABLES_OWNER, flywheelMigrations)
  }

  purgeExpired(now: number, retentionDays: number): Promise<FlywheelPurgeCounts> {
    const before = now - retentionDays * 86_400_000
    // A report's `day` is in the database's time zone, and `YYYY-MM-DD` sorts as the days do.
    const firstKeptDay = flywheelDayOf(before, this[flywheelDatabase].timeZone)
    return this[flywheelDatabase].handle().transaction().execute(async (trx) => {
      const evidence = await trx.deleteFrom('flywheel_turn_evidence').where('evaluated_at', '<', before).executeTakeFirst()
      const jobs = await trx.deleteFrom('flywheel_jobs').where('status', 'in', ['done', 'failed', 'cancelled']).where('ended_at', '<', before).executeTakeFirst()
      const reports = await trx.updateTable('flywheel_daily_reports').set({ markdown: null, quotes: null, error: null })
        .where('day', '<', firstKeptDay)
        .where(({ eb, or }) => or([eb('markdown', 'is not', null), eb('error', 'is not', null)]))
        .executeTakeFirst()
      const issues = await trx.updateTable('flywheel_issues').set({ question_excerpt: null, judgment: null, case_draft: null })
        .where('asked_at', '<', before)
        .where('status', 'not in', ISSUE_STATUSES_KEPT_WHOLE)
        .where(({ eb, or }) => or([eb('question_excerpt', 'is not', null), eb('judgment', 'is not', null), eb('case_draft', 'is not', null)]))
        .executeTakeFirst()
      return { evidence: Number(evidence.numDeletedRows), jobs: Number(jobs.numDeletedRows), reports: Number(reports.numUpdatedRows), issues: Number(issues.numUpdatedRows) }
    })
  }
}
