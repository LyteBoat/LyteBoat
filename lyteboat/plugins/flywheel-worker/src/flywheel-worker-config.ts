/**
 * The flywheel worker's settings: the judging model, how often it looks for
 * ended turns and for jobs, the lease and the token budgets a claim is made
 * within, how a failed attempt is retried, and what is purged when.
 * @module @lyteboat/flywheel-worker/flywheel-worker-config
 */

import z from '@deepseek-ai/schemastery'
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
  /** Tokens set aside from the agent's budget when a job is claimed. */
  reserveTokensPerJob: number
  /** Each agent's token budget per day and per minute. */
  dailyTokenLimit: number
  minuteTokenLimit: number
  /** A job leased more often than this fails. */
  maxAttempts: number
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
  /** How many days an evaluation's long text and ended jobs are kept. */
  retentionDays: number
  /** The time of day (`HH:MM` in `timeZone`) after which the daily purge runs. */
  purgeAfter: string
  /** The IANA time zone `purgeAfter` is read in. */
  timeZone: string
}

/** The schema of {@link FlywheelWorkerConfig}: it takes any part of the config and fills in the defaults. */
export const flywheelWorkerConfigSchema: z<Partial<FlywheelWorkerConfig>, FlywheelWorkerConfig> = z.object({
  model: z.union([z.object({ provider: z.string().required(), model: z.string().required() }), z.const(undefined)]),
  scanIntervalMs: z.natural().min(1).default(30_000),
  lookbackMs: z.natural().default(24 * 3_600_000),
  pollIntervalMs: z.natural().min(1).default(2_000),
  concurrency: z.natural().min(1).default(4),
  leaseMs: z.natural().min(3).default(120_000),
  reserveTokensPerJob: z.natural().default(21_000),
  dailyTokenLimit: z.natural().default(20_000_000),
  minuteTokenLimit: z.natural().default(200_000),
  maxAttempts: z.natural().min(1).default(5),
  priorTurns: z.natural().default(2),
  materialRetryMs: z.natural().min(1).default(15_000),
  materialGiveUpMs: z.natural().default(3_600_000),
  retryBaseMs: z.natural().min(1).default(30_000),
  retryMaxMs: z.natural().min(1).default(15 * 60_000),
  questionExcerptChars: z.natural().default(200),
  retentionDays: z.natural().default(90),
  purgeAfter: z.string().pattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/u).default('23:30'),
  timeZone: z.string().default('Asia/Shanghai'),
})
