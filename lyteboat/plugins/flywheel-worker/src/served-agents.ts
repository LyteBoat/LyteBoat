/**
 * The agents a flywheel worker serves: every agent of the catalog, each with
 * the model it is judged with (the worker's configured model, else the model
 * the agent's `agent.yml` declares) or the reason it cannot be judged. The
 * store learns of an agent, its built capabilities (one per skill, and the
 * general answer every agent has), and that reason when the agent is first
 * seen and whenever the catalog holds a different build of it.
 * @module @lyteboat/flywheel-worker/served-agents
 */

import type { Context } from '@deepseek-ai/cordis'
import type { AgentCatalogEntry } from '@lyteboat/agent-catalog'
import type {} from '@lyteboat/agent-inspector'
import { FLYWHEEL_GENERAL_CAPABILITY } from '@lyteboat/contracts/flywheel'
import type { FlywheelCapability, FlywheelJudgeModel } from '@lyteboat/contracts/flywheel'
import type {} from '@lyteboat/flywheel-store/agents'

/** One agent a worker serves, as it reports it. */
export interface FlywheelWorkerServedAgent {
  agentId: string
  /** The model the agent's turns are judged with; absent when none resolves. */
  model?: FlywheelJudgeModel
  /** Why the agent's turns are not judged; absent when they are. */
  blockedReason?: string
}

/** A served agent with what its jobs read: its directory. */
export interface FlywheelServedAgent extends FlywheelWorkerServedAgent {
  dir: string
}

const NO_MODEL_REASON = 'no judging model: agent.yml declares no model and the flywheel worker is given none'

/** The served agents and what the store was told of them. */
export class FlywheelServedAgents {
  /** What the store was last told of each agent: the build and the model, as one string. */
  private readonly told = new Map<string, string>()

  /**
   * @param ctx - the host context.
   * @param givenModel - the model the worker was given for every agent, read at each use; undefined: each agent's declared model.
   */
  constructor(private readonly ctx: Context, private readonly givenModel: () => FlywheelJudgeModel | undefined) {}

  /** Every agent the catalog holds now, with its judging model. */
  current(): FlywheelServedAgent[] {
    return this.ctx.agentCatalog.list().map(entry => this.servedOf(entry))
  }

  /** The agents the store knows from this worker: the ones a scan and a claim cover. */
  known(): FlywheelServedAgent[] {
    return this.current().filter(agent => this.told.has(agent.agentId))
  }

  /**
   * One agent the store knows from this worker.
   * @param agentId - the agent.
   * @returns undefined when the catalog no longer holds it or the store was never told of it.
   */
  get(agentId: string): FlywheelServedAgent | undefined {
    const entry = this.ctx.agentCatalog.get(agentId)
    return entry === undefined || !this.told.has(agentId) ? undefined : this.servedOf(entry)
  }

  /**
   * Tell the store of every agent it was not told of in its current build. An
   * agent that fails is logged and tried again by the next call.
   * @param now - the time (epoch ms).
   */
  async sync(now: number): Promise<void> {
    const entries = this.ctx.agentCatalog.list()
    for (const agentId of [...this.told.keys()]) {
      if (!entries.some(entry => entry.id === agentId)) this.told.delete(agentId)
    }
    for (const entry of entries) {
      const agent = this.servedOf(entry)
      const build = `${entry.identity.digest} ${agent.model === undefined ? '' : `${agent.model.provider}/${agent.model.model}`}`
      if (this.told.get(entry.id) === build) continue
      try {
        if (await this.tell(agent, now)) this.told.set(entry.id, build)
      } catch (error: unknown) {
        this.ctx.logger.warn(`lyteboat flywheel worker: agent ${entry.id} is not synced: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /**
   * An agent's built capabilities, as the store is told of them.
   * @param agentId - the agent.
   * @returns one capability per skill, then the general answer; undefined when the agent left the catalog.
   */
  async builtCapabilities(agentId: string): Promise<FlywheelCapability[] | undefined> {
    const inspected = await this.ctx.agentInspector.skills(agentId)
    if (inspected === undefined) return undefined
    return [
      ...inspected.skills.map((skill): FlywheelCapability => ({ agentId, capabilityId: skill.name, kind: 'built', skill: skill.name, name: skill.name, description: skill.description, enabled: true })),
      { agentId, kind: 'built', ...FLYWHEEL_GENERAL_CAPABILITY, enabled: true },
    ]
  }

  /** @returns false when the agent left the catalog before its skills were read. */
  private async tell(agent: FlywheelServedAgent, now: number): Promise<boolean> {
    const builtCapabilities = await this.builtCapabilities(agent.agentId)
    if (builtCapabilities === undefined) return false
    await this.ctx.flywheelStoreAgents.sync({
      agentId: agent.agentId,
      skills: builtCapabilities,
      ...agent.blockedReason === undefined ? {} : { blockedReason: agent.blockedReason },
      now,
    })
    return true
  }

  private servedOf(entry: AgentCatalogEntry): FlywheelServedAgent {
    const model = this.givenModel() ?? (entry.model === undefined ? undefined : { provider: entry.model.provider, model: entry.model.model })
    return { agentId: entry.id, dir: entry.dir, ...model === undefined ? { blockedReason: NO_MODEL_REASON } : { model } }
  }
}
