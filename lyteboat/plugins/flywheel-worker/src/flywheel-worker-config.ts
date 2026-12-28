/**
 * The flywheel worker's settings: the judging model, how often it looks for
 * ended turns and for jobs, the lease and the token budgets a claim is made
 * within (each kind of job with its own estimate), how a failed attempt is
 * retried, when a waiting job is given up, when yesterday's report is asked
 * for and what it reads, and what is purged when. It holds no time zone: the worker reads days and times of day in the
 * time zones the flywheel store records.
 * @module @lyteboat/flywheel-worker/flywheel-worker-config
 */

import z from '@deepseek-ai/schemastery'
import { FLYWHEEL_RATE_TIER_FACTORS } from '@lyteboat/contracts/flywheel'
import type { FlywheelJudgeModel } from '@lyteboat/contracts/flywheel'

/** The worker's validated config; every field but `model` has a default. */
export interface FlywheelWorkerConfig {
  /** The model every agent is judged with unless the caller that starts the work names one; absent: each agent's own declared model. */
  model?: FlywheelJudgeModel | undefined
  /** How often the turn metrics are read for ended turns. */
  scanIntervalMs: number
  /** How far before the last scan a scan reads again: a turn's metric is filed by its start, so a long turn appears late. */
  lookbackMs: number
  /** How long an idle job slot waits before it asks for a job again. */
  pollIntervalMs: number
  /** How many jobs run at once. */
  concurrency: number
  /** How long a job's lease lasts; it is renewed at a third of this. */
  leaseMs: number
  /**
   * Tokens set aside from the agent's budget when a job is claimed: an
   * estimate of what one job uses, not a ceiling. A job that used more is
   * settled in full when it ends, so a budget can be passed by the difference.
   */
  reserveTokensPerJob: number
  /** Each agent's token budget per day and per minute. */
  dailyTokenLimit: number
  minuteTokenLimit: number
  /** A job leased more often than this fails. */
  maxAttempts: number
  /** How long after its queueing a job may still start: one that is older and still waits, or was left running under a lapsed lease, ends as failed (`expired`). */
  jobMaxAgeMs: number
  /** How many earlier exchanges of the session a judge reads with the turn. */
  priorTurns: number
  /** How long a job waits when the session log does not hold its turn's end yet, and when it stops waiting. */
  materialRetryMs: number
  materialGiveUpMs: number
  /** The wait after a retryable model failure: it doubles per attempt up to the maximum. */
  retryBaseMs: number
  retryMaxMs: number
  /** How much of the question is kept beside the evaluation. */
  questionExcerptChars: number
  /** The time of day (`HH:MM` in the agent's time zone, as the store records it) after which yesterday's report is asked for, once yesterday's scoring is finished. */
  reportAfter: string
  /** The time of day (`HH:MM` in the agent's time zone) from which yesterday's report is asked for even while scoring is unfinished; not before `reportAfter`. */
  reportDeadline: string
  /** The most judged turns a report may quote. */
  reportSampleLimit: number
  /** Tokens set aside from the agent's budget when a report job is claimed: an estimate, settled in full when the job ends, as for a scoring job. */
  reserveTokensPerReport: number
  /** Tokens set aside from the agent's budget when a deep review's job is claimed, and when an eval case draft's is: estimates, settled in full when the job ends, as for a scoring job. */
  reserveTokensPerReview: number
  reserveTokensPerDraft: number
  /** How many days an evaluation's long text, a report's text, a review turn's long text, and ended jobs are kept. */
  retentionDays: number
  /** The time of day (`HH:MM` in the time zone the database's days are cut in) after which the daily purge runs. */
  purgeAfter: string
}

const TIME_OF_DAY = /^(?:[01]\d|2[0-3]):[0-5]\d$/u

/** The schema of {@link FlywheelWorkerConfig}: it takes any part of the config and fills in the defaults. */
export const flywheelWorkerConfigSchema: z<Partial<FlywheelWorkerConfig>, FlywheelWorkerConfig> = z.object({
  model: z.union([z.object({ provider: z.string().required(), model: z.string().required() }), z.const(undefined)]),
  scanIntervalMs: z.natural().min(1).default(30_000),
  lookbackMs: z.natural().default(24 * 3_600_000),
  pollIntervalMs: z.natural().min(1).default(2_000),
  concurrency: z.natural().min(1).default(4),
  leaseMs: z.natural().min(3).default(120_000),
  // A job makes up to four model calls (scoring, verification, and a repair of each), estimated at 7,000 tokens a call.
  reserveTokensPerJob: z.natural().default(28_000),
  dailyTokenLimit: z.natural().default(20_000_000),
  minuteTokenLimit: z.natural().default(200_000),
  maxAttempts: z.natural().min(1).default(5),
  jobMaxAgeMs: z.natural().min(1).default(2 * 24 * 3_600_000),
  priorTurns: z.natural().default(2),
  materialRetryMs: z.natural().min(1).default(15_000),
  materialGiveUpMs: z.natural().default(3_600_000),
  retryBaseMs: z.natural().min(1).default(30_000),
  retryMaxMs: z.natural().min(1).default(15 * 60_000),
  questionExcerptChars: z.natural().default(200),
  reportAfter: z.string().pattern(TIME_OF_DAY).default('00:05'),
  reportDeadline: z.string().pattern(TIME_OF_DAY).default('06:00'),
  reportSampleLimit: z.natural().default(30),
  // One call: the day's material (32,000 characters by the judge's default) and the report it writes.
  reserveTokensPerReport: z.natural().default(40_000),
  // A scoring job's estimate, for a turn without a stored evaluation, and two more calls with a repair of each: against the skill's text, and on the next question.
  reserveTokensPerReview: z.natural().default(44_000),
  // One call and its repair: the turn with its earlier exchanges, and the case it writes.
  reserveTokensPerDraft: z.natural().default(12_000),
  retentionDays: z.natural().default(90),
  purgeAfter: z.string().pattern(TIME_OF_DAY).default('23:30'),
})

const DAY_MS = 24 * 3_600_000

/**
 * Refuse settings the schema lets through: a key it does not know, and ones that pass one by one and contradict each other.
 * @param flywheelWorkerConfig - the validated config.
 * @throws when a key is unknown, when no job could ever be claimed within the token budgets, when ended jobs are purged while a scan still reads their turns, or when the report's deadline is before the time it is first asked for.
 */
export function assertFlywheelWorkerConfigCoherent(flywheelWorkerConfig: FlywheelWorkerConfig): void {
  // schemastery passes unknown keys through; a misspelt or removed one must not be ignored.
  const known = Object.keys(flywheelWorkerConfigSchema.dict ?? {})
  const unknown = Object.keys(flywheelWorkerConfig).filter(key => !known.includes(key))
  if (unknown.length > 0) throw new Error(`lyteboat flywheel worker: unknown config key ${unknown.map(key => JSON.stringify(key)).join(', ')}; allowed: ${known.join(', ')}`)
  const { dailyTokenLimit, minuteTokenLimit, retentionDays, lookbackMs, reportAfter, reportDeadline } = flywheelWorkerConfig
  const highestMinuteLimit = minuteTokenLimit * Math.max(...Object.values(FLYWHEEL_RATE_TIER_FACTORS))
  for (const reservation of ['reserveTokensPerJob', 'reserveTokensPerReport', 'reserveTokensPerReview', 'reserveTokensPerDraft'] as const) {
    const reserved = flywheelWorkerConfig[reservation]
    if (reserved > dailyTokenLimit) {
      throw new Error(`lyteboat flywheel worker: ${reservation} (${String(reserved)}) is more than dailyTokenLimit (${String(dailyTokenLimit)}), so no job could ever be claimed`)
    }
    if (reserved > highestMinuteLimit) {
      throw new Error(`lyteboat flywheel worker: ${reservation} (${String(reserved)}) is more than minuteTokenLimit at the highest rate tier (${String(highestMinuteLimit)}), so no job could ever be claimed`)
    }
  }
  // Both are `HH:MM`, which sorts as text the way it sorts as time.
  if (reportDeadline < reportAfter) {
    throw new Error(`lyteboat flywheel worker: reportDeadline (${reportDeadline}) is before reportAfter (${reportAfter}); the report waits for unfinished scoring from reportAfter until reportDeadline`)
  }
  // A turn is queued once because its job's row is still there; a job purged inside the lookback would be queued and scored again after a restart.
  if (retentionDays * DAY_MS < lookbackMs) {
    throw new Error(`lyteboat flywheel worker: retentionDays (${String(retentionDays)}) is shorter than lookbackMs (${String(lookbackMs)} ms), so a purged job's turn would be scored again`)
  }
}
