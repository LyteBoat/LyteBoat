/**
 * @lyteboat/flywheel-worker — the standing work of the scoring process: it
 * finds ended turns in the turn metrics and queues a scoring job for each,
 * leases jobs within each agent's token budget and has the judge score them,
 * and purges what outlived its retention. It writes no SQL of its own: every
 * read and write goes through the flywheel store's services.
 *
 * The work starts once the agent catalog has declared its agents, and
 * repeats every `scanIntervalMs`: the store is told of each agent whose build
 * is new to it (its skills as built capabilities, and why it cannot be judged
 * when no model resolves), the turn metrics are scanned, and the daily purge
 * runs when it is due. The job slots run beside the scans. A scan or a job
 * that fails is logged and the work goes on. Disposing the plugin stops the
 * scans, aborts the running model calls, and writes nothing more, so the
 * leases of the jobs it held lapse. `ctx.flywheelWorker` answers which agents
 * the worker serves and with which model.
 * @module @lyteboat/flywheel-worker
 */

import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import { Context, Service } from '@deepseek-ai/cordis'
import type {} from '@lyteboat/agent-catalog'
import { abortableDelay } from './abortable-delay.ts'
import { flywheelWorkerConfigSchema, type FlywheelWorkerConfig } from './flywheel-worker-config.ts'
import { FlywheelJobRunner } from './job-runner.ts'
import { FlywheelRetentionPurge } from './retention-purge.ts'
import { FlywheelServedAgents, type FlywheelWorkerServedAgent } from './served-agents.ts'
import { FlywheelTurnDiscovery } from './turn-discovery.ts'

export type { FlywheelWorkerConfig } from './flywheel-worker-config.ts'
export type { FlywheelWorkerServedAgent } from './served-agents.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelWorker: FlywheelWorkerService
  }
}

/** Host service: the scoring process's standing work, and the agents it serves. */
export class FlywheelWorkerService extends Service {
  static inject = ['agentCatalog', 'agentInspector', 'sessionIndex', 'turnMetricsReader', 'flywheelStore', 'flywheelStoreAgents', 'flywheelStoreJobs', 'flywheelJudge']
  // The loader applies a class plugin's static Config, not the module's.
  static Config = flywheelWorkerConfigSchema

  private readonly agents: FlywheelServedAgents
  private readonly discovery: FlywheelTurnDiscovery
  private readonly jobs: FlywheelJobRunner
  private readonly purge: FlywheelRetentionPurge
  /** The catalog failure last logged, so a standing one is logged once. */
  private catalogFailure: string | undefined

  /**
   * @param ctx - the host context: the catalog, the session index, the turn metrics, the store, and the judge.
   * @param workerConfig - the validated config.
   * @throws when the config's time zone is not one the runtime knows.
   */
  constructor(ctx: Context, private readonly workerConfig: FlywheelWorkerConfig) {
    super(ctx, 'flywheelWorker')
    // Leases and heartbeats name the process; the suffix tells two workers of one host apart after a pid is reused.
    const workerId = `${hostname()}-${String(process.pid)}-${randomBytes(3).toString('hex')}`
    this.agents = new FlywheelServedAgents(ctx, workerConfig.model)
    this.discovery = new FlywheelTurnDiscovery(ctx, workerConfig, workerId)
    this.jobs = new FlywheelJobRunner(ctx, workerConfig, this.agents, workerId)
    this.purge = new FlywheelRetentionPurge(ctx, workerConfig)
    ctx.effect(() => {
      const stopping = new AbortController()
      const work = this.work(stopping.signal)
      return async () => {
        stopping.abort()
        await work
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

  /** The scans, one after another, and the job slots beside them, until the signal aborts; it never rejects. */
  private async work(stopping: AbortSignal): Promise<void> {
    await this.catalogSettled()
    if (stopping.aborted) return
    await this.scan()
    const slots = this.jobs.run(stopping)
    while (!stopping.aborted) {
      await abortableDelay(this.workerConfig.scanIntervalMs, stopping)
      if (!stopping.aborted) await this.scan()
    }
    await slots
  }

  private async scan(): Promise<void> {
    const now = Date.now()
    await this.catalogSettled()
    await this.step('syncing the agents', () => this.agents.sync(now))
    await this.step('scanning the turn metrics', () => this.discovery.scan(this.agents.known(), now))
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
