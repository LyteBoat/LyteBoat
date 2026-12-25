/**
 * What the flywheel store's tests share: a host with the datasource and the
 * store's five services on one database file, and sample judgings.
 */
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { sql } from 'kysely'
import type { FlywheelEvaluationRecord, FlywheelTurnEvaluation, FlywheelTurnJudging } from '@lyteboat/contracts/flywheel'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import FlywheelStoreService, { type Config as FlywheelStoreConfig } from '@lyteboat/flywheel-store'
import FlywheelStoreAgentsService from '@lyteboat/flywheel-store/agents'
import FlywheelStoreInsightService from '@lyteboat/flywheel-store/insight'
import FlywheelStoreJobsService from '@lyteboat/flywheel-store/jobs'
import FlywheelStoreReportsService from '@lyteboat/flywheel-store/reports'
import { MockAdapter, createLyteboatUnitHost } from '@lyteboat/testkit'
import { lyteboatTempDir } from '@lyteboat/testkit/scratch'
import { FLYWHEEL_TABLES_OWNER, flywheelMigrations } from '../../src/flywheel-migrations.ts'

/** 2026-03-10 09:00 in Asia/Shanghai. */
export const MORNING = Date.UTC(2026, 2, 10, 1, 0, 0)
export const MINUTE_MS = 60_000
export const DAY_MS = 86_400_000

/** @returns a database file in a directory of the running test's own. */
export function flywheelDatabaseFile(): string {
  return join(lyteboatTempDir('flywheel-store'), 'db', 'lyteboat.sqlite')
}

/**
 * Mount the datasource and the store's five services, as one process has them.
 * @param file - the database file.
 * @param storeConfig - the store's settings; a scoring process (`migrate: true`) in Asia/Shanghai when absent.
 * @returns the host.
 */
export async function mountFlywheelStore(file: string, storeConfig: FlywheelStoreConfig = { migrate: true }): Promise<Context> {
  const ctx = await createLyteboatUnitHost(new MockAdapter([]))
  await ctx.plugin(DatasourceSqlService, { file })
  await ctx.plugin(FlywheelStoreService, storeConfig)
  await ctx.plugin(FlywheelStoreAgentsService)
  await ctx.plugin(FlywheelStoreJobsService)
  await ctx.plugin(FlywheelStoreInsightService)
  await ctx.plugin(FlywheelStoreReportsService)
  return ctx
}

/**
 * Run one statement on the flywheel's tables, for a state no service method writes.
 * @param ctx - a host whose store is available.
 * @param statement - the statement.
 */
export async function runOnFlywheelTables(ctx: Context, statement: string): Promise<void> {
  const opened = await ctx.datasourceSql.open({ name: FLYWHEEL_TABLES_OWNER, migrations: flywheelMigrations, mode: 'existing' })
  if (opened.state !== 'ready') throw new Error(`the flywheel's tables are ${opened.state}`)
  await sql.raw(statement).execute(opened.db)
}

/**
 * @param evaluation - what differs from a good in-scope turn that exercised no capability.
 * @param usedTokens - what the judging cost.
 * @returns a judging.
 */
export function sampleJudging(evaluation: Partial<FlywheelTurnEvaluation> = {}, usedTokens = 0): FlywheelTurnJudging {
  return {
    evaluation: {
      boundary: 'in_scope',
      summary: 'The agent answered the question.',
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
    modelCalls: usedTokens > 0 ? 1 : 0,
    usedTokens,
    rawOutputs: ['{"boundary":"in_scope"}'],
    cuts: [{ part: 'tool:lookup', hadChars: 9000, keptChars: 4000 }],
  }
}

/** One capability of a judging, scored the same on every automatic dimension. */
export function scoredCapability(capability: string, score = 5): FlywheelTurnEvaluation['capabilities'][number] {
  const dimension = { score, reason: 'as shown', evidence: [3] }
  return { capability, dimensions: { task_resolution: dimension, groundedness: dimension, skill_match: dimension } }
}

/**
 * @param turn - the turn number in session `s1` of agent `helper`, asked `turn` minutes after {@link MORNING}.
 * @param evaluation - what differs from a good in-scope turn.
 * @param record - what differs of the turn's own facts.
 * @returns the record of a judged turn.
 */
export function sampleRecord(turn: number, evaluation: Partial<FlywheelTurnEvaluation> = {}, record: Partial<FlywheelEvaluationRecord> = {}): FlywheelEvaluationRecord {
  return {
    agentId: 'helper',
    sessionId: 's1',
    turn,
    userId: 'u1',
    askedAt: MORNING + turn * MINUTE_MS,
    outcome: 'completed',
    firstTurn: turn === 1,
    questionExcerpt: `question ${String(turn)}`,
    judging: sampleJudging(evaluation),
    ...record,
  }
}

/** The skills of the sample agent `helper`. */
export const HELPER_SKILLS = [
  { capabilityId: 'skill-orders', skill: 'orders', name: 'Order lookup', description: 'Finds an order and its state.' },
  { capabilityId: 'skill-refunds', skill: 'refunds', name: 'Refunds', description: 'Starts and tracks a refund.' },
]

/**
 * Make the sample agent `helper` known with {@link HELPER_SKILLS}.
 * @param ctx - the host.
 * @param agentId - the agent; `helper` when absent.
 */
export async function syncHelper(ctx: Context, agentId = 'helper'): Promise<void> {
  await ctx.flywheelStoreAgents.sync({ agentId, skills: HELPER_SKILLS, now: MORNING })
}
