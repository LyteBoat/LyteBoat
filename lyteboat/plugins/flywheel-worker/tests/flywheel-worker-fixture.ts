/**
 * The flywheel worker on the unit host, with everything it reads and writes
 * mounted, not stubbed: the agent catalog and inspector over the fixture
 * agents, a JSONL session store with the session index, the turn-metrics
 * recorder and reader, and the SQL datasource with the flywheel store's eight
 * services and the judge over a scratch database. Two scripted models stand at the boundary:
 * one answers the agents' own turns (provider `mock`), one answers the judge
 * (provider `judge`). A turn is run by the real agent loop: the session store
 * keeps its log and the recorder writes its metric, as in the service that
 * runs agents.
 */
import { appendFileSync, mkdirSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { expect, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model'
import AgentPresetRegistry from '@deepseek-ai/dsh-agent-preset-registry'
import { createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import AgentCatalogService from '@lyteboat/agent-catalog'
import AgentInspectorService from '@lyteboat/agent-inspector'
import type { LyteboatRequestOwner, LyteboatTurnMetric } from '@lyteboat/contracts'
import type { FlywheelAgentState, FlywheelJob, FlywheelJudgeModel } from '@lyteboat/contracts/flywheel'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import LyteboatDistroService from '@lyteboat/distro'
import FlywheelJudgeService from '@lyteboat/flywheel-judge'
import FlywheelStoreService from '@lyteboat/flywheel-store'
import FlywheelStoreAgentsService from '@lyteboat/flywheel-store/agents'
import FlywheelStoreCasesService from '@lyteboat/flywheel-store/cases'
import FlywheelStoreInsightService from '@lyteboat/flywheel-store/insight'
import FlywheelStoreIssuesService from '@lyteboat/flywheel-store/issues'
import FlywheelStoreJobsService from '@lyteboat/flywheel-store/jobs'
import FlywheelStoreReportsService, { type FlywheelDailyReportReading } from '@lyteboat/flywheel-store/reports'
import FlywheelStoreReviewsService from '@lyteboat/flywheel-store/reviews'
import FlywheelWorkerService, { type FlywheelWorkerConfig } from '@lyteboat/flywheel-worker'
import ModelSideCallService from '@lyteboat/model-side-call'
import SessionIndexService from '@lyteboat/session-index'
import SkillRouterService from '@lyteboat/skill-router'
import { MockAdapter, createLyteboatUnitHost, textResponse } from '@lyteboat/testkit'
import { lyteboatTempDir } from '@lyteboat/testkit/scratch'
import ToolPolicyService from '@lyteboat/tool-policy'
import TurnMetricsRecorder from '@lyteboat/turn-metrics'
import TurnMetricsReaderService from '@lyteboat/turn-metrics/reader'
import TurnOutcomeService from '@lyteboat/turn-outcome'

type ModelScript = ConstructorParameters<typeof MockAdapter>[0]

/** The model the worker is configured to judge with in most tests. */
export const JUDGE_MODEL: FlywheelJudgeModel = { provider: 'judge', model: 'judge-1' }

/** An end user of the fixture's agents. */
const ALICE: LyteboatRequestOwner = { kind: 'user', id: 'alice' }

/**
 * A judge model's answer that passes the judge's validation, as a script entry.
 * @param capability - a built capability the turn is scored under, citing the turn's answer; absent: the turn only asked the user for more.
 */
export function judgeAnswer(capability?: string): (options: GenerateOptions) => StreamChunk[] {
  return (options) => {
    const prompt = options.messages[0]?.content.find(block => block.type === 'text')?.text ?? ''
    const { turn } = JSON.parse(prompt) as { turn: { items: { seq: number; kind: string }[] } }
    const evidence = [turn.items.findLast(item => item.kind === 'assistant')?.seq ?? -1]
    const scored = { status: 'assessable', score: 4, reason: 'the answer names a day', evidence }
    return textResponse(JSON.stringify({
      boundary: 'in_scope',
      summary: 'The turn answered the question.',
      capabilities: capability === undefined ? [] : [{ capability, task_resolution: scored, groundedness: scored, skill_match: scored }],
      context_loss: { detected: false, reason: null },
      clarification: capability === undefined ? { triggered: true, capability: null, gap: 'which order is meant' } : { triggered: false, capability: null, gap: null },
      new_demand: { detected: false, label: null, goal: null },
      attributions: {},
      detail_requests: [],
    }))
  }
}

const DAY_MS = 86_400_000

const agentsRoot = fileURLToPath(new URL('./fixtures/agents', import.meta.url))

/** Short waits, so a test sees a scan, a poll, and a second look for a late turn within milliseconds. */
const FAST: Partial<FlywheelWorkerConfig> = { scanIntervalMs: 20, pollIntervalMs: 10, materialRetryMs: 30 }

/** How a turn is asked. */
interface AskOptions {
  agentId?: string
  owner?: LyteboatRequestOwner
}

/** The worker's surroundings, and the steps a test takes in them. */
interface WorkerFixture {
  ctx: Context
  /** The requests the judge's model received. */
  judgeModel: MockAdapter
  /** A second agent root, empty until a test writes an agent into it and reloads the catalog. */
  addedAgentsDir: string
  /**
   * Mount the worker, start its standing work, and wait until the store knows its agents.
   * @returns the worker's disposer.
   */
  startWorker(config?: Partial<FlywheelWorkerConfig>): Promise<() => Promise<void>>
  /** Mount the worker without starting its standing work. */
  mountWorker(config?: Partial<FlywheelWorkerConfig>): Promise<void>
  /** Run one turn of a session to its end; a session id seen before continues that session. */
  ask(sessionId: string, question: string, options?: AskOptions): Promise<Agent>
  /** Start a turn and cancel it while its model call is open. */
  askAndCancel(sessionId: string, question: string, options?: AskOptions): Promise<Agent>
  /** Append the metric of a turn that starts now, as the recorder files it, for a turn the session store does not hold. */
  recordMetric(sessionId: string, turn: number): void
  /** An agent's jobs, by session and turn. */
  jobs(agentId?: string): Promise<FlywheelJob[]>
  /** What one day's reports of an agent read as. */
  reportOf(day: string, agentId?: string): Promise<FlywheelDailyReportReading>
  /** An agent's scoring state; it must be known. */
  agentState(agentId?: string): Promise<FlywheelAgentState>
  /** Wait until `count` turn metrics of the agent's last day are on disk and a scan that started afterwards has finished. */
  scannedAfterMetrics(count: number, agentId?: string): Promise<void>
  /** Wait until a scan that started at or after `time` has run every step: the scan after it has moved the agent's scan position. */
  scanCompletedAfter(time: number, agentId?: string): Promise<void>
  /**
   * Take the database's write lock on a second connection, as a transaction of another process holds it.
   * @returns the function that gives the lock back.
   */
  lockDatabase(): () => void
  /**
   * Make the turn metrics of one UTC day (`YYYY-MM-DD`) unreadable: a directory stands where the day's file belongs.
   * @returns the function that removes it.
   */
  breakMetricsOf(day: string): () => void
}

/**
 * Build the worker's surroundings for the running test.
 * @param script - what the agents' model and the judge's model answer, call by call.
 * @param agentIds - the fixture agents to serve; all of them when absent.
 * @param storeTimeZone - the time zone the flywheel store cuts days in.
 */
export async function workerFixture(script: { agents?: ModelScript; judge?: ModelScript }, agentIds?: string[], storeTimeZone = 'Asia/Shanghai'): Promise<WorkerFixture> {
  const root = lyteboatTempDir('flywheel-worker')
  const metricsDir = join(root, 'run-metrics')
  const databaseFile = join(root, 'db', 'lyteboat.sqlite')
  const addedAgentsDir = join(root, 'agents')
  mkdirSync(addedAgentsDir)
  const agentModel = new MockAdapter(script.agents ?? [])
  const judgeModel = new MockAdapter(script.judge ?? [])
  const ctx = await createLyteboatUnitHost(agentModel)
  ctx.effect(() => ctx.llm.registerAdapter(['judge'], judgeModel))
  // The registry mounts an agent's rows through a Loader tree of its own.
  await ctx.plugin(Loader)
  await ctx.plugin(SkillRegistry)
  await ctx.plugin(LyteboatDistroService)
  await ctx.plugin(ToolPolicyService)
  await ctx.plugin(ModelSideCallService)
  await ctx.plugin(SkillRouterService, {})
  await ctx.plugin(AgentPresetRegistry, { default: 'none' })
  await ctx.plugin(AgentDefaultModelConfig, { provider: 'mock', model: 'mock' })
  await ctx.plugin(AgentCatalogService, { roots: [agentsRoot, addedAgentsDir], workdirsDir: join(root, 'workdirs'), ...agentIds === undefined ? {} : { include: agentIds } })
  await ctx.plugin(AgentInspectorService)
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions') })
  await ctx.plugin(TurnOutcomeService)
  await ctx.plugin(SessionIndexService)
  await ctx.plugin(TurnMetricsRecorder, { dir: metricsDir, heartbeatMs: 60_000 })
  await ctx.plugin(TurnMetricsReaderService, { dir: metricsDir })
  await ctx.plugin(DatasourceSqlService, { file: databaseFile, lockWaitMs: 5_000 })
  await ctx.plugin(FlywheelStoreService, { migrate: true, timeZone: storeTimeZone, probeIntervalMs: 5_000 })
  await ctx.plugin(FlywheelStoreAgentsService)
  await ctx.plugin(FlywheelStoreJobsService)
  await ctx.plugin(FlywheelStoreInsightService)
  await ctx.plugin(FlywheelStoreReportsService)
  await ctx.plugin(FlywheelStoreReviewsService)
  await ctx.plugin(FlywheelStoreIssuesService)
  await ctx.plugin(FlywheelStoreCasesService)
  await ctx.plugin(FlywheelJudgeService)
  await ctx.agentCatalog.whenReady()

  const agents = new Map<string, Agent>()

  const agentOf = async (sessionId: string, agentId: string): Promise<Agent> => {
    const known = agents.get(sessionId)
    if (known !== undefined) return known
    const cwd = ctx.agentCatalog.get(agentId)?.workdir
    if (cwd === undefined) throw new Error(`the fixture serves no agent ${agentId}`)
    // The loop's create takes only `cwd` in its type; the session store keeps the preset id it is given, as the registry's does.
    const agent = await ctx.agentLoop.create(SessionId(sessionId), { provider: 'mock', model: 'mock' }, { cwd, agentPreset: agentId } as { cwd?: string })
    agents.set(sessionId, agent)
    return agent
  }

  const messageOf = (question: string, owner: LyteboatRequestOwner): ReturnType<typeof createUserMessage> =>
    createUserMessage({ content: [{ type: 'text', text: question }], source: { kind: 'user', lyteboatRequest: { owner } } as { kind: 'user' } })

  const jobs: WorkerFixture['jobs'] = async (agentId = 'desk') => {
    const listed = await ctx.flywheelStoreJobs.list({ agentId, limit: 100 })
    const keyOf = (job: FlywheelJob): string => job.target.kind === 'report' ? job.target.day : `${job.target.sessionId} ${String(job.target.turn)}`
    return listed.jobs.toSorted((left, right) => keyOf(left).localeCompare(keyOf(right)))
  }

  const agentState: WorkerFixture['agentState'] = async (agentId = 'desk') => {
    const state = (await ctx.flywheelStoreAgents.list()).find(candidate => candidate.agentId === agentId)
    if (state === undefined) throw new Error(`the store does not know agent ${agentId}`)
    return state
  }

  return {
    ctx,
    judgeModel,
    addedAgentsDir,
    jobs,
    agentState,
    reportOf: (day, agentId = 'desk') => ctx.flywheelStoreReports.read(agentId, day),
    mountWorker: async (config = {}) => {
      await ctx.plugin(FlywheelWorkerService, { ...FAST, ...config })
    },
    startWorker: async (config = {}) => {
      const worker = ctx.plugin(FlywheelWorkerService, { ...FAST, ...config })
      await worker
      ctx.flywheelWorker.start()
      const served = ctx.agentCatalog.list().map(agent => agent.id).sort()
      await vi.waitFor(async () => { expect((await ctx.flywheelStoreAgents.list()).map(state => state.agentId).sort()).toEqual(served) })
      return () => worker.dispose()
    },
    ask: async (sessionId, question, { agentId = 'desk', owner = ALICE } = {}) => {
      const agent = await agentOf(sessionId, agentId)
      agent.followup(messageOf(question, owner))
      await agent.whenIdle()
      return agent
    },
    recordMetric: (sessionId, turn) => {
      const metric: LyteboatTurnMetric = {
        agentId: 'desk', sessionId, turn, owner: ALICE, startedAt: Date.now(), durationMs: 5, firstContentMs: 5,
        steps: 1, modelRequests: 1, auxCalls: 0, tools: [], activatedSkills: [], outcome: 'completed',
      }
      mkdirSync(metricsDir, { recursive: true })
      // One file per UTC day, as the recorder names them.
      appendFileSync(join(metricsDir, `${new Date(metric.startedAt).toISOString().slice(0, 10)}.jsonl`), `${JSON.stringify(metric)}\n`)
    },
    askAndCancel: async (sessionId, question, { agentId = 'desk', owner = ALICE } = {}) => {
      const agent = await agentOf(sessionId, agentId)
      const before = agentModel.requests.length
      agent.followup(messageOf(question, owner))
      await vi.waitFor(() => { expect(agentModel.requests.length).toBe(before + 1) })
      agent.cancel({ kind: 'user' })
      await agent.whenIdle()
      return agent
    },
    scannedAfterMetrics: async (count, agentId = 'desk') => {
      await vi.waitFor(async () => { expect(await ctx.turnMetricsReader.records(Date.now() - DAY_MS, Date.now(), agentId)).toHaveLength(count) })
      const writtenBy = Date.now()
      await vi.waitFor(async () => { expect((await agentState(agentId)).scannedTo).toBeGreaterThan(writtenBy) })
    },
    scanCompletedAfter: async (time, agentId = 'desk') => {
      let scannedTo = 0
      await vi.waitFor(async () => {
        scannedTo = (await agentState(agentId)).scannedTo
        expect(scannedTo).toBeGreaterThanOrEqual(time)
      })
      await vi.waitFor(async () => { expect((await agentState(agentId)).scannedTo).toBeGreaterThan(scannedTo) })
    },
    lockDatabase: () => {
      const otherConnection = new DatabaseSync(databaseFile)
      otherConnection.exec('begin immediate')
      return () => {
        otherConnection.exec('commit')
        otherConnection.close()
      }
    },
    breakMetricsOf: (day) => {
      const dayFile = join(metricsDir, `${day}.jsonl`)
      mkdirSync(dayFile, { recursive: true })
      return () => { rmdirSync(dayFile) }
    },
  }
}
