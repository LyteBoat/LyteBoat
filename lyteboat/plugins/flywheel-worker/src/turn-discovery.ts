/**
 * How the worker finds ended turns: for each served agent that is enabled, it
 * reads the turn metrics from a lookback before the agent's last scan to now
 * and queues a scoring job for every turn an end user asked that the user did
 * not cancel. A metric is filed by its turn's start and written at its end,
 * so each scan reads the lookback again; the store queues a turn once. Every
 * served agent gets a heartbeat, and an agent whose metrics were read gets
 * its scan position moved to the scan's time.
 * @module @lyteboat/flywheel-worker/turn-discovery
 */

import type { Context } from '@deepseek-ai/cordis'
import type { LyteboatTurnMetric } from '@lyteboat/contracts'
import type { FlywheelAgentState, FlywheelJobTarget } from '@lyteboat/contracts/flywheel'
import type {} from '@lyteboat/flywheel-store/agents'
import type {} from '@lyteboat/flywheel-store/jobs'
import type {} from '@lyteboat/turn-metrics/reader'
import type { FlywheelWorkerConfig } from './flywheel-worker-config.ts'
import type { FlywheelServedAgent } from './served-agents.ts'

/**
 * @param metric - a turn's metric.
 * @returns whether the turn is scored: an end user asked it (an operator's turn from the Studio is a test), and the user did not cancel it.
 */
export function isFlywheelScoredTurn(metric: LyteboatTurnMetric): boolean {
  return metric.owner?.kind === 'user' && metric.outcome !== 'aborted'
}

/** The worker's scan of the turn metrics. */
export class FlywheelTurnDiscovery {
  /** The turns this process already handed to the store, by agent, with each turn's start: a scan sends only the new ones of its window. */
  private readonly queued = new Map<string, Map<string, number>>()

  constructor(
    private readonly ctx: Context,
    private readonly discoveryConfig: Pick<FlywheelWorkerConfig, 'lookbackMs'>,
    private readonly workerId: string,
  ) {}

  /**
   * Scan once. An agent whose scan fails is logged, keeps its scan position,
   * and is read again by the next scan.
   * @param agents - the agents the store knows from this worker.
   * @param now - the scan's time (epoch ms).
   */
  async scan(agents: readonly FlywheelServedAgent[], now: number): Promise<void> {
    const states = new Map((await this.ctx.flywheelStoreAgents.list()).map(state => [state.agentId, state]))
    for (const { agentId } of agents) {
      const state = states.get(agentId)
      if (state === undefined) continue
      try {
        if (state.enabled) await this.queueEndedTurns(state, now)
        await this.ctx.flywheelStoreAgents.heartbeat(agentId, { workerId: this.workerId, now, ...state.enabled ? { scannedTo: now } : {} })
      } catch (error: unknown) {
        this.ctx.logger.warn(`lyteboat flywheel worker: scanning agent ${agentId} failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  private async queueEndedTurns(state: FlywheelAgentState, now: number): Promise<void> {
    const from = Math.max(0, state.scannedTo - this.discoveryConfig.lookbackMs)
    const queued = this.queued.get(state.agentId) ?? new Map<string, number>()
    this.queued.set(state.agentId, queued)
    for (const [turnKey, startedAt] of queued) {
      if (startedAt < from) queued.delete(turnKey)
    }
    const found = (await this.ctx.turnMetricsReader.records(from, now, state.agentId))
      .filter(metric => metric.startedAt >= state.startedAt && isFlywheelScoredTurn(metric) && !queued.has(`${metric.sessionId}\n${String(metric.turn)}`))
    if (found.length === 0) return
    const targets = found.map((metric): FlywheelJobTarget => ({ kind: 'evaluate', agentId: metric.agentId, sessionId: metric.sessionId, turn: metric.turn }))
    const added = await this.ctx.flywheelStoreJobs.enqueue(targets, now)
    for (const metric of found) queued.set(`${metric.sessionId}\n${String(metric.turn)}`, metric.startedAt)
    if (added > 0) this.ctx.logger.debug(`lyteboat flywheel worker: queued ${String(added)} turn(s) of agent ${state.agentId}`)
  }
}
