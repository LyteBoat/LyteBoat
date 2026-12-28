/**
 * The Studio API with the flywheel's store beside it, as the flywheel specs
 * call it: the SQL datasource and the store's eight services are mounted on
 * the Studio fixture's host over one database file, and seeded through those
 * services. Turn metrics are written as serve's recorder writes them.
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { LyteboatTurnMetric } from '@lyteboat/contracts'
import type { FlywheelDailyReportReference, FlywheelEvaluationRecord, FlywheelJobClaim, FlywheelTurnEvaluation } from '@lyteboat/contracts/flywheel'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import FlywheelStoreService, { type Config as FlywheelStoreConfig } from '@lyteboat/flywheel-store'
import FlywheelStoreAgentsService from '@lyteboat/flywheel-store/agents'
import FlywheelStoreCasesService from '@lyteboat/flywheel-store/cases'
import FlywheelStoreInsightService from '@lyteboat/flywheel-store/insight'
import FlywheelStoreIssuesService from '@lyteboat/flywheel-store/issues'
import FlywheelStoreJobsService from '@lyteboat/flywheel-store/jobs'
import FlywheelStoreReportsService from '@lyteboat/flywheel-store/reports'
import FlywheelStoreReviewsService from '@lyteboat/flywheel-store/reviews'
import type { StudioApiConfig } from '@lyteboat/studio-api'
import { MockAdapter, createLyteboatUnitHost } from '@lyteboat/testkit'
import { studioFixture, type StudioFixture } from './studio-fixture.ts'

export const MINUTE_MS = 60_000
export const HOUR_MS = 3_600_000
export const DAY_MS = 86_400_000
/** 2026-03-10 09:00 in Asia/Shanghai, the time zone the store cuts days in. */
export const MORNING = Date.UTC(2026, 2, 10, 1, 0, 0)
export const DAY = '2026-03-10'
export const ONE_DAY = `from=${DAY}&to=${DAY}`

/** The skills the flywheel knows of the Studio fixture's agent `alpha`. */
const ALPHA_SKILLS = [
  { capabilityId: 'skill-orders', skill: 'orders', name: 'Order lookup', description: 'Finds an order and its state.' },
  { capabilityId: 'skill-refunds', skill: 'refunds', name: 'Refunds', description: 'Starts and tracks a refund.' },
]

/** One answer of the Studio API. */
interface StudioAnswer<T> {
  status: number
  body: T
}

/** A Studio API whose host also carries the flywheel's store. */
interface StudioFlywheelFixture {
  studio: StudioFixture
  ctx: Context
  /** The database file the store reads. */
  file: string
  /** A GET as the viewer `vera`, or as the admin `root`. */
  get<T = unknown>(path: string, as?: 'admin' | 'viewer'): Promise<StudioAnswer<T>>
  /** A POST as the admin `root`, or as the viewer. */
  post<T = unknown>(path: string, body: unknown, as?: 'admin' | 'viewer'): Promise<StudioAnswer<T>>
  /** The audit log's lines. */
  audit(): Record<string, unknown>[]
}

/**
 * Mount the datasource and the store's eight services on a host.
 * @param ctx - the host.
 * @param file - the database file.
 * @param storeConfig - the store's settings.
 */
async function mountStudioFlywheelStore(ctx: Context, file: string, storeConfig: FlywheelStoreConfig): Promise<void> {
  await ctx.plugin(DatasourceSqlService, { file })
  await ctx.plugin(FlywheelStoreService, storeConfig)
  await ctx.plugin(FlywheelStoreAgentsService)
  await ctx.plugin(FlywheelStoreJobsService)
  await ctx.plugin(FlywheelStoreInsightService)
  await ctx.plugin(FlywheelStoreReportsService)
  await ctx.plugin(FlywheelStoreReviewsService)
  await ctx.plugin(FlywheelStoreIssuesService)
  await ctx.plugin(FlywheelStoreCasesService)
}

/**
 * A host of its own that migrates the database, as a scoring process does.
 * @param file - the database file.
 * @returns the host.
 */
export async function scoringProcessHost(file: string): Promise<Context> {
  const ctx = await createLyteboatUnitHost(new MockAdapter([]))
  await mountStudioFlywheelStore(ctx, file, { migrate: true })
  return ctx
}

/**
 * Start the Studio API and mount the flywheel's store on its host.
 * @param options - `store`: the store's settings, a store that migrates when absent, none at all when false; `config`: the Studio API's; `workspace`: add the `ledger` agent, which has skills and tools.
 */
export async function studioFlywheelFixture(options: { store?: FlywheelStoreConfig | false; config?: StudioApiConfig; workspace?: boolean } = {}): Promise<StudioFlywheelFixture> {
  const studio = await studioFixture(options.config ?? {}, options.workspace === true ? { workspace: true } : {})
  mkdirSync(studio.metricsDir, { recursive: true })
  const file = join(studio.root, 'db', 'lyteboat.sqlite')
  if (options.store !== false) await mountStudioFlywheelStore(studio.ctx, file, options.store ?? { migrate: true })
  const viewer = await studio.login('vera', 'pw-vera')
  const admin = await studio.login('root', 'pw-root')
  return {
    studio,
    ctx: studio.ctx,
    file,
    get: async <T>(path: string, as: 'admin' | 'viewer' = 'viewer') => {
      const { status, body } = await studio.call('GET', path, { token: as === 'admin' ? admin : viewer })
      return { status, body: body as T }
    },
    post: async <T>(path: string, requestBody: unknown, as: 'admin' | 'viewer' = 'admin') => {
      const { status, body } = await studio.call('POST', path, { token: as === 'admin' ? admin : viewer, body: requestBody })
      return { status, body: body as T }
    },
    audit: () => readFileSync(join(studio.studioDir, 'audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>),
  }
}

/**
 * Make an agent known to the flywheel with {@link ALPHA_SKILLS}.
 * @param ctx - a host with the store.
 * @param agentId - the agent; `alpha` when absent.
 */
export async function syncFlywheelAgent(ctx: Context, agentId = 'alpha'): Promise<void> {
  await ctx.flywheelStoreAgents.sync({ agentId, skills: ALPHA_SKILLS, now: MORNING })
}

/** One capability of a judging, scored the same on every automatic dimension. */
export function scoredCapability(capability: string, score = 5): FlywheelTurnEvaluation['capabilities'][number] {
  const dimension = { score, reason: 'as shown', evidence: [3] }
  return { capability, dimensions: { task_resolution: dimension, groundedness: dimension, skill_match: dimension } }
}

/**
 * @param turn - the turn number in session `s1` of agent `alpha`, asked `turn` minutes after {@link MORNING}.
 * @param evaluation - what differs from a good in-scope turn that exercised no capability.
 * @param record - what differs of the turn's own facts.
 * @returns the record of a judged turn.
 */
export function judgedTurn(turn: number, evaluation: Partial<FlywheelTurnEvaluation> = {}, record: Partial<FlywheelEvaluationRecord> = {}): FlywheelEvaluationRecord {
  return {
    agentId: 'alpha',
    sessionId: 's1',
    turn,
    userId: 'u1',
    askedAt: MORNING + turn * MINUTE_MS,
    outcome: 'completed',
    firstTurn: turn === 1,
    questionExcerpt: `question ${String(turn)}`,
    judging: {
      evaluation: {
        boundary: 'in_scope',
        summary: `The agent answered question ${String(turn)}.`,
        capabilities: [],
        dimensionScores: { task_resolution: 5, groundedness: 4, skill_match: 5 },
        score: 4.6,
        verdict: 'good',
        verification: 'light_only',
        attributions: [],
        evidence: [{ seq: 3, role: 'assistant', excerpt: 'Here is the answer.' }],
        ...evaluation,
      },
      stamp: { model: 'mock/judge', rubricVersion: '1', promptVersion: '1' },
      modelCalls: 0,
      usedTokens: 0,
      rawOutputs: ['{"boundary":"in_scope"}'],
      cuts: [],
    },
    ...record,
  }
}

/**
 * Store judged turns, each written a minute after it was asked.
 * @param ctx - a host with the store.
 * @param records - the turns.
 */
export async function recordJudgedTurns(ctx: Context, records: readonly FlywheelEvaluationRecord[]): Promise<void> {
  for (const record of records) await ctx.flywheelStore.recordEvaluation(record, { now: record.askedAt + MINUTE_MS })
}

/** One turn of `alpha` as serve's recorder writes it. */
export function turnMetric(startedAt: number, extra: Partial<LyteboatTurnMetric> = {}): LyteboatTurnMetric {
  return {
    agentId: 'alpha', sessionId: 's1', turn: 1, owner: { kind: 'user', id: 'u1' }, startedAt, durationMs: 2_000, firstContentMs: 400,
    steps: 1, modelRequests: 1, auxCalls: 0, tools: [], activatedSkills: [], outcome: 'completed', ...extra,
  }
}

/** Append turn metrics, one file per UTC day, as the recorder names them. */
export function writeTurnMetrics(studio: StudioFixture, rows: readonly LyteboatTurnMetric[]): void {
  for (const row of rows) appendFileSync(join(studio.metricsDir, `${new Date(row.startedAt).toISOString().slice(0, 10)}.jsonl`), `${JSON.stringify(row)}\n`)
}

/**
 * Lease the queued `report` job, as a scoring process does.
 * @param ctx - a host with the store.
 * @param now - the time.
 * @returns the lease.
 */
export async function claimReportJob(ctx: Context, now: number): Promise<FlywheelJobClaim> {
  const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now, leaseMs: MINUTE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['report'] })
  if (claim === undefined) throw new Error('no report job is queued')
  return claim
}

/**
 * @param ctx - a host with the store.
 * @param turn - a judged turn of session `s1` of `alpha`.
 * @param ref - the quote's mark.
 * @returns the reference a report makes to that turn's current judging.
 */
export async function reportReferenceTo(ctx: Context, turn: number, ref: string): Promise<FlywheelDailyReportReference> {
  const evaluation = await ctx.flywheelStore.readEvaluation({ agentId: 'alpha', sessionId: 's1', turn })
  if (evaluation === undefined) throw new Error(`turn ${String(turn)} was never judged`)
  return { ref, agentId: 'alpha', sessionId: 's1', turn, evaluationId: evaluation.evaluationId, evaluationRevision: evaluation.revision }
}
