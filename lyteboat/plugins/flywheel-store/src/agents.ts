/**
 * The `flywheelStoreAgents` service: each agent's scoring state, its
 * capabilities, and its token budget.
 * @module @lyteboat/flywheel-store/agents
 */

import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelAgentState, FlywheelCapability, FlywheelRateTier } from '@lyteboat/contracts/flywheel'

/** What a scoring process knows of an agent it serves. */
export interface FlywheelAgentSync {
  agentId: string
  /** The agent's skills now, as built capabilities: `capabilityId`, `skill`, `name`, `description`. */
  skills: Pick<FlywheelCapability, 'capabilityId' | 'skill' | 'name' | 'description'>[]
  /** Why the agent cannot be scored; absent when it can. */
  blockedReason?: string
  now: number
}

/** What an operator changes of an agent's scoring. */
export interface FlywheelAgentUpdate {
  enabled?: boolean
  paused?: boolean
  rateTier?: FlywheelRateTier
}

/** The `flywheelStoreAgents` service. */
export interface FlywheelStoreAgents {
  /** @returns every agent the store knows, by id. */
  list(): Promise<FlywheelAgentState[]>
  /**
   * @param agentId - the agent.
   * @returns its capabilities, candidates included; a merged one names what it was merged into.
   */
  capabilities(agentId: string): Promise<FlywheelCapability[]>
  /**
   * Make the agent known and bring its built capabilities in line with its
   * skills: a new agent starts enabled, scored from `now`; a skill that left
   * is disabled, never removed.
   * @param agent - the agent, its skills, and whether it can be scored.
   * @returns the agent's state.
   */
  sync(agent: FlywheelAgentSync): Promise<FlywheelAgentState>
  /**
   * @param agentId - the agent.
   * @param update - what to change.
   * @returns its state, or undefined for an agent the store does not know.
   */
  update(agentId: string, update: FlywheelAgentUpdate): Promise<FlywheelAgentState | undefined>
  /**
   * Say a scoring process serves the agent, and how far it has looked.
   * @param agentId - the agent.
   * @param beat - which process, when, and the time every earlier turn metric was looked at (it only moves forward).
   */
  heartbeat(agentId: string, beat: { workerId: string; now: number; scannedTo?: number }): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelStoreAgents: FlywheelStoreAgents
  }
}

export default class FlywheelStoreAgentsService {
  constructor(_ctx: Context) {
    throw new Error('lyteboat flywheel store: not implemented')
  }
}
