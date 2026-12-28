/**
 * @lyteboat/flywheel-worker — the standing work of the scoring process: it
 * finds ended turns in the turn metrics and queues a scoring job for each,
 * leases jobs within each agent's token budget and has the judge score them,
 * asks for each agent's report of yesterday and has the judge write it, and
 * purges what outlived its retention. It writes no SQL of its own: every
 * read and write goes through the flywheel store's services.
 *
 * Once started, the work begins when the agent catalog has declared its
 * agents, and repeats every `scanIntervalMs`: the store is told of each agent whose build
 * is new to it (its built capabilities, and why it cannot be judged when no
 * model resolves), the turn metrics are scanned, the jobs that waited longer
 * than `jobMaxAgeMs` are given up, yesterday's reports are asked for once
 * they are due, and the daily purge runs when it is due. The job slots run
 * beside the scans: they score turns and write the reports asked for, by the
 * scans or by anyone else, and judge the deep reviews and draft the eval
 * cases a person asked for. A scan or a job
 * that fails is logged and the work goes on. Disposing the plugin stops the
 * scans, aborts the running model calls, and writes no job's end, so the
 * leases of the jobs it held lapse; its one last write ends its heartbeat on
 * the agents it served, so a reader sees at once that nobody serves them. A
 * process that is killed writes nothing, and its heartbeat goes stale. The
 * worker has no time zone of its own: an agent's day and the purge's day are
 * read in the time zones the store records. `ctx.flywheelWorker` answers which agents
 * the worker serves and with which model, and scores one turn on request,
 * outside the queue. Mounting the plugin starts nothing: the composition's
 * runner calls `start()`, so a one-off command mounts the same row and asks
 * for one turn.
 * @module @lyteboat/flywheel-worker
 */

import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import { Context, Service } from '@deepseek-ai/cordis'
import type {} from '@lyteboat/agent-catalog'
import type { FlywheelCapability, FlywheelJudgeModel, FlywheelTurnJudging, FlywheelTurnRef } from '@lyteboat/contracts/flywheel'
import type {} from '@lyteboat/flywheel-judge'
import type {} from '@lyteboat/flywheel-store'
import type {} from '@lyteboat/flywheel-store/agents'
import type {} from '@lyteboat/flywheel-store/cases'
import type {} from '@lyteboat/flywheel-store/insight'
import type {} from '@lyteboat/flywheel-store/issues'
import type {} from '@lyteboat/flywheel-store/reports'
import type {} from '@lyteboat/flywheel-store/reviews'
import type {} from '@lyteboat/session-index'
import { abortableDelay } from './abortable-delay.ts'
import { FlywheelDraftJob } from './draft-job.ts'
import { flywheelEvaluationRecordOf } from './evaluation-record.ts'
import { assertFlywheelWorkerConfigCoherent, flywheelWorkerConfigSchema, type FlywheelWorkerConfig } from './flywheel-worker-config.ts'
import { FlywheelJobRunner } from './job-runner.ts'
import { FlywheelReportJob } from './report-job.ts'
import { FlywheelReportSchedule } from './report-schedule.ts'
import { FlywheelRetentionPurge } from './retention-purge.ts'
import { FlywheelReviewJob } from './review-job.ts'
import { FlywheelServedAgents, type FlywheelServedAgent, type FlywheelWorkerServedAgent } from './served-agents.ts'
import { FlywheelTurnDiscovery } from './turn-discovery.ts'

export type { FlywheelWorkerConfig } from './flywheel-worker-config.ts'
export type { FlywheelWorkerServedAgent } from './served-agents.ts'

/** One turn scored on request, or why it was not. */
export type FlywheelTurnScoring =
  | { scored: true; judging: FlywheelTurnJudging; /** Whether the judging was stored as the turn's evaluation. */ saved: boolean }
  | {
    scored: false
    /**
     * `agent_unknown` (the catalog holds no such agent), `no_model` (no
     * judging model resolves for it), `turn_missing` (the session is not the
     * agent's, or its log holds no such ended turn), `turn_cancelled` (its
     * user cancelled it, so it is never judged), `judge_failed`.
     */
    reason: 'agent_unknown' | 'no_model' | 'turn_missing' | 'turn_cancelled' | 'judge_failed'
    message: string
  }

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelWorker: FlywheelWorkerService
  }
}

/** Host service: the scoring process's standing work, and the agents it serves. */
export class FlywheelWorkerService extends Service {
  static inject = ['agentCatalog', 'agentInspector', 'sessionIndex', 'turnMetricsReader', 'flywheelStore', 'flywheelStoreAgents', 'flywheelStoreJobs', 'flywheelStoreInsight', 'flywheelStoreReports', 'flywheelStoreReviews', 'flywheelStoreIssues', 'flywheelStoreCases', 'flywheelJudge']
  // The loader applies a class plugin's static Config, not the module's.
  static Config = flywheelWorkerConfigSchema

  private readonly agents: FlywheelServedAgents
  private readonly discovery: FlywheelTurnDiscovery
  private readonly jobs: FlywheelJobRunner
  private readonly reportSchedule: FlywheelReportSchedule
  private readonly purge: FlywheelRetentionPurge
  /** The catalog failure last logged, so a standing one is logged once. */
  private catalogFailure: string | undefined
  /** The plugin's own context: a service method sees its caller's as `this.ctx`, and the standing work must end with this plugin, not with whoever started it. */
  private readonly ownContext: Context
  private started = false
  /** The name leases and heartbeats carry for this process. */
  private readonly workerId: string
  /** The model a caller named for every agent, over the configured one. */
  private givenModel: FlywheelJudgeModel | undefined

  /**
   * @param ctx - the host context: the catalog, the session index, the turn metrics, the store's services, and the judge.
   * @param flywheelWorkerConfig - the validated config.
   * @throws when the config's settings contradict each other.
   */
  constructor(ctx: Context, private readonly flywheelWorkerConfig: FlywheelWorkerConfig) {
    super(ctx, 'flywheelWorker')
    assertFlywheelWorkerConfigCoherent(flywheelWorkerConfig)
    this.ownContext = ctx
    // The suffix tells two workers of one host apart after a pid is reused.
    this.workerId = `${hostname()}-${String(process.pid)}-${randomBytes(3).toString('hex')}`
    this.agents = new FlywheelServedAgents(ctx, () => this.givenModel ?? flywheelWorkerConfig.model)
    this.discovery = new FlywheelTurnDiscovery(ctx, flywheelWorkerConfig, this.workerId)
    const kinds = { reports: new FlywheelReportJob(ctx, flywheelWorkerConfig), reviews: new FlywheelReviewJob(ctx, flywheelWorkerConfig), drafts: new FlywheelDraftJob(ctx) }
    this.jobs = new FlywheelJobRunner(ctx, flywheelWorkerConfig, this.agents, kinds, this.workerId)
    this.reportSchedule = new FlywheelReportSchedule(ctx, flywheelWorkerConfig)
    this.purge = new FlywheelRetentionPurge(ctx, flywheelWorkerConfig)
  }

  /**
   * Start the standing work: the scans and the job slots, until the plugin is disposed.
   * @param model - the model every agent is judged with, in place of the configured one; absent: the configured one, else each agent's own.
   * @throws when the work was already started.
   */
  start(model?: FlywheelJudgeModel): void {
    if (this.started) throw new Error('lyteboat flywheel worker: the standing work was already started')
    this.started = true
    if (model !== undefined) this.givenModel = model
    this.ownContext.effect(() => {
      const stopping = new AbortController()
      const work = this.work(stopping.signal)
      return async () => {
        stopping.abort()
        await work
        await this.endHeartbeat()
      }
    }, 'lyteboat flywheel worker: the standing work')
  }

  /**
   * The agents the catalog holds, each with the model its turns are judged
   * with or the reason they are not; complete once the catalog is ready.
   */
  served(): FlywheelWorkerServedAgent[] {
    return this.agents.current().map(({ agentId, model, blockedReason }) => ({
      agentId,
      ...model === undefined ? {} : { model },
      ...blockedReason === undefined ? {} : { blockedReason },
    }))
  }

  /**
   * Score one turn now, outside the queue and outside the token budgets.
   * @param turn - the turn.
   * @param request - whether to store the judging as the turn's evaluation, the signal that aborts the model calls, and the model to judge this turn with in place of the worker's.
   * @returns the judging, or why there is none.
   * @throws when the session's log cannot be read, or the agent's diagnosis file is invalid.
   */
  async scoreTurn(turn: FlywheelTurnRef, request: { save: boolean; signal: AbortSignal; model?: FlywheelJudgeModel }): Promise<FlywheelTurnScoring> {
    await this.catalogSettled()
    const agent = this.agents.current().find(candidate => candidate.agentId === turn.agentId)
    if (agent === undefined) return { scored: false, reason: 'agent_unknown', message: `the agent catalog holds no agent "${turn.agentId}"` }
    const model = request.model ?? agent.model
    if (model === undefined) return { scored: false, reason: 'no_model', message: agent.blockedReason ?? 'no judging model' }
    const material = await this.ctx.sessionIndex.turnMaterial(turn, { prior: this.flywheelWorkerConfig.priorTurns, nextQuestion: false })
    if (material === undefined) return { scored: false, reason: 'turn_missing', message: `session ${turn.sessionId} of agent ${turn.agentId} holds no ended turn ${String(turn.turn)}` }
    if (material.outcome === 'aborted') return { scored: false, reason: 'turn_cancelled', message: 'the turn was cancelled by its user and is never judged' }
    const profile = this.ctx.flywheelJudge.readAgentProfile(agent.dir)
    if (request.save) await this.makeKnown(agent)
    const capabilities = await this.capabilitiesOf(agent)
    const outcome = await this.ctx.flywheelJudge.evaluateTurn({ material, capabilities, ...profile === undefined ? {} : { profile }, model }, request.signal)
    if (!outcome.ok) return { scored: false, reason: 'judge_failed', message: `${outcome.failure.code}: ${outcome.failure.message}` }
    if (request.save) await this.ctx.flywheelStore.recordEvaluation(flywheelEvaluationRecordOf(material, outcome.judging, this.flywheelWorkerConfig.questionExcerptChars), { now: Date.now() })
    return { scored: true, judging: outcome.judging, saved: request.save }
  }

  /** Tell the store of an agent it has never seen, so a stored judging has capabilities to count under; one it knows is the standing work's to keep. */
  private async makeKnown(agent: FlywheelServedAgent): Promise<void> {
    if ((await this.ctx.flywheelStoreAgents.list()).some(known => known.agentId === agent.agentId)) return
    await this.ctx.flywheelStoreAgents.sync({ agentId: agent.agentId, skills: await this.agents.builtCapabilities(agent.agentId) ?? [], now: Date.now() })
  }

  /** The capabilities a judge may name: the store's when it knows the agent, else the agent's built ones. */
  private async capabilitiesOf(agent: FlywheelServedAgent): Promise<FlywheelCapability[]> {
    if (this.ctx.flywheelStore.availability().available) {
      const stored = (await this.ctx.flywheelStoreAgents.capabilities(agent.agentId)).filter(capability => capability.enabled && capability.mergedInto === undefined)
      if (stored.length > 0) return stored
    }
    return await this.agents.builtCapabilities(agent.agentId) ?? []
  }

  /** Tell the store this process serves no agent any more; a failure leaves the heartbeat to go stale, as a killed process's does. */
  private async endHeartbeat(): Promise<void> {
    try {
      await this.ownContext.flywheelStoreAgents.endHeartbeat(this.workerId, Date.now())
    } catch (error: unknown) {
      this.ownContext.logger.warn(`lyteboat flywheel worker: its heartbeat was not ended, so its agents read as served until the heartbeat is stale: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** The scans, one after another, and the job slots beside them, until the signal aborts; it never rejects. */
  private async work(stopping: AbortSignal): Promise<void> {
    await this.catalogSettled()
    if (stopping.aborted) return
    await this.scan()
    const slots = this.jobs.run(stopping)
    while (!stopping.aborted) {
      await abortableDelay(this.flywheelWorkerConfig.scanIntervalMs, stopping)
      if (!stopping.aborted) await this.scan()
    }
    await slots
  }

  private async scan(): Promise<void> {
    const now = Date.now()
    await this.catalogSettled()
    await this.step('syncing the agents', () => this.agents.sync(now))
    await this.step('scanning the turn metrics', () => this.discovery.scan(this.agents.known(), now))
    await this.step('giving up the jobs that waited too long', () => this.jobs.abandonOverdue(now))
    await this.step('asking for the daily reports', () => this.reportSchedule.beginDueReports(this.agents.known(), now))
    await this.step('the daily purge', () => this.purge.purgeIfDue(now))
  }

  /** The catalog after any declaration or reload under way; an agent that failed is not served, the rest are. */
  private async catalogSettled(): Promise<void> {
    try {
      await this.ctx.agentCatalog.whenReady()
      this.catalogFailure = undefined
    } catch (error: unknown) {
      const failure = error instanceof Error ? error.message : String(error)
      if (failure !== this.catalogFailure) this.ctx.logger.warn(`lyteboat flywheel worker: the agent catalog reports a failure; the agents that mounted are served: ${failure}`)
      this.catalogFailure = failure
    }
  }

  private async step(label: string, run: () => Promise<void>): Promise<void> {
    try {
      await run()
    } catch (error: unknown) {
      this.ctx.logger.error(`lyteboat flywheel worker: ${label} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

export default FlywheelWorkerService
