/**
 * The `flywheelStoreAgents` service: each agent's scoring state, its
 * capabilities (merging a candidate into another included), and its token
 * budget.
 * @module @lyteboat/flywheel-store/agents
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { Kysely } from 'kysely'
import { z } from 'zod'
import { FLYWHEEL_RATE_TIERS } from '@lyteboat/contracts/flywheel'
import type { FlywheelAgentState, FlywheelCapability, FlywheelRateTier } from '@lyteboat/contracts/flywheel'
import { flywheelCapabilityOf, readFlywheelCapabilityRows } from './capability-rows.ts'
import { mergeFlywheelDemand, type FlywheelDemandMerge, type FlywheelDemandMergeOutcome } from './demand-merge.ts'
import { assertFlywheelTextFits } from './flywheel-column-lengths.ts'
import { recordedFlywheelTimeZone, type FlywheelDatabase } from './flywheel-database.ts'
import type { FlywheelAgentsTable, FlywheelTables } from './flywheel-tables.ts'
import { sharedFlywheelDatabase } from './shared-flywheel-database.ts'
import { flywheelSettledTokens, liveFlywheelReservations } from './token-budget.ts'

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
  /**
   * @param now - the time `usedTokensToday` is counted at; the current time when absent.
   * @returns every agent the store knows, by id.
   */
  list(now?: number): Promise<FlywheelAgentState[]>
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
   * @throws when an id, a name, or the reason is longer than its column holds.
   */
  sync(agent: FlywheelAgentSync): Promise<FlywheelAgentState>
  /**
   * Change an agent's scoring. Enabling an agent that was disabled starts its
   * scoring anew: `startedAt` and `scannedTo` move to the time of the call,
   * so no turn that started while it was disabled, or before, is scored.
   * Pausing and resuming move neither.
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
  /**
   * Say a scoring process stopped: every agent whose last heartbeat is that
   * process's has none from now on, so a reader sees at once that nobody
   * serves it. An agent another process has served since keeps that
   * process's heartbeat.
   * @param workerId - the process that stopped.
   * @param now - the time (epoch ms).
   */
  endHeartbeat(workerId: string, now: number): Promise<void>
  /**
   * Count a candidate capability under another capability from now on, for
   * the turns already judged as well: the statistics read a merged
   * candidate's turns as its target's. A candidate that has others merged
   * into it carries them along.
   * @param agentId - the agent.
   * @param merge - the candidate to merge away, and what it merges into.
   * @returns whether it was merged, or why not.
   */
  mergeDemand(agentId: string, merge: FlywheelDemandMerge): Promise<FlywheelDemandMergeOutcome>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelStoreAgents: FlywheelStoreAgents
  }
}

const rateTierSchema = z.enum(FLYWHEEL_RATE_TIERS)

function flywheelAgentStateOf(agent: FlywheelAgentsTable, reservedTokens: number, now: number): FlywheelAgentState {
  return {
    agentId: agent.agent_id,
    enabled: agent.enabled === 1,
    paused: agent.paused === 1,
    ...(agent.blocked_reason === null ? {} : { blockedReason: agent.blocked_reason }),
    startedAt: agent.started_at,
    scannedTo: agent.scanned_to,
    timeZone: agent.time_zone,
    rateTier: rateTierSchema.parse(agent.rate_tier),
    usedTokensToday: flywheelSettledTokens(agent, now).day + reservedTokens,
    ...(agent.heartbeat_at === null ? {} : { heartbeatAt: agent.heartbeat_at }),
    ...(agent.worker_id === null ? {} : { workerId: agent.worker_id }),
  }
}

/** Host service: each agent's scoring state and capabilities. */
export default class FlywheelStoreAgentsService extends Service implements FlywheelStoreAgents {
  static inject = ['flywheelStore']
  private readonly database: FlywheelDatabase

  constructor(ctx: Context) {
    super(ctx, 'flywheelStoreAgents')
    this.database = sharedFlywheelDatabase(ctx)
  }

  async list(now = Date.now()): Promise<FlywheelAgentState[]> {
    const db = this.database.handle()
    const agents = await db.selectFrom('flywheel_agents').selectAll().orderBy('agent_id').execute()
    const reserved = await liveFlywheelReservations(db, now)
    return agents.map(agent => flywheelAgentStateOf(agent, reserved.get(agent.agent_id) ?? 0, now))
  }

  async capabilities(agentId: string): Promise<FlywheelCapability[]> {
    return (await readFlywheelCapabilityRows(this.database.handle(), agentId)).map(flywheelCapabilityOf)
  }

  sync(agent: FlywheelAgentSync): Promise<FlywheelAgentState> {
    const { agentId, now } = agent
    const timeZone = this.database.timeZone
    return this.database.handle().transaction().execute(async (trx) => {
      const recorded = await recordedFlywheelTimeZone(trx)
      if (recorded !== undefined && recorded !== timeZone) throw new Error(`lyteboat flywheel store: the database cuts days in ${recorded}, and this process is configured for ${timeZone}`)
      assertFlywheelTextFits('flywheel_agents', { agent_id: agentId, blocked_reason: agent.blockedReason ?? null, time_zone: timeZone })
      const known = await trx.selectFrom('flywheel_agents').select('agent_id').where('agent_id', '=', agentId).executeTakeFirst()
      if (known === undefined) {
        await trx.insertInto('flywheel_agents').values({
          agent_id: agentId, enabled: 1, paused: 0, blocked_reason: agent.blockedReason ?? null,
          started_at: now, scanned_to: now, time_zone: timeZone, rate_tier: 'adaptive',
          budget_day: '', used_tokens: 0, budget_minute: 0, minute_used_tokens: 0,
          heartbeat_at: null, worker_id: null, updated_at: now,
        }).execute()
      } else {
        await trx.updateTable('flywheel_agents').set({ blocked_reason: agent.blockedReason ?? null, updated_at: now }).where('agent_id', '=', agentId).execute()
      }
      await this.syncBuiltCapabilities(trx, agent)
      return this.state(trx, agentId, now)
    })
  }

  async update(agentId: string, update: FlywheelAgentUpdate): Promise<FlywheelAgentState | undefined> {
    const now = Date.now()
    return this.database.handle().transaction().execute(async (trx) => {
      const changes = {
        ...(update.enabled === undefined ? {} : { enabled: update.enabled ? 1 : 0 }),
        ...(update.paused === undefined ? {} : { paused: update.paused ? 1 : 0 }),
        ...(update.rateTier === undefined ? {} : { rate_tier: update.rateTier }),
      }
      const known = await trx.selectFrom('flywheel_agents').select(['enabled', 'scanned_to']).where('agent_id', '=', agentId).executeTakeFirst()
      if (known === undefined) return undefined
      const restart = update.enabled === true && known.enabled === 0 ? { started_at: now, scanned_to: Math.max(known.scanned_to, now) } : {}
      await trx.updateTable('flywheel_agents').set({ ...changes, ...restart, updated_at: now }).where('agent_id', '=', agentId).execute()
      return this.state(trx, agentId, now)
    })
  }

  async heartbeat(agentId: string, beat: { workerId: string; now: number; scannedTo?: number }): Promise<void> {
    await this.database.handle().transaction().execute(async (trx) => {
      const agent = await trx.selectFrom('flywheel_agents').select('scanned_to').where('agent_id', '=', agentId).executeTakeFirst()
      if (agent === undefined) return
      await trx.updateTable('flywheel_agents')
        .set({ worker_id: beat.workerId, heartbeat_at: beat.now, scanned_to: Math.max(agent.scanned_to, beat.scannedTo ?? agent.scanned_to), updated_at: beat.now })
        .where('agent_id', '=', agentId)
        .execute()
    })
  }

  async endHeartbeat(workerId: string, now: number): Promise<void> {
    await this.database.handle().transaction().execute(trx => trx.updateTable('flywheel_agents')
      .set({ heartbeat_at: null, worker_id: null, updated_at: now })
      .where('worker_id', '=', workerId)
      .execute())
  }

  mergeDemand(agentId: string, merge: FlywheelDemandMerge): Promise<FlywheelDemandMergeOutcome> {
    return this.database.handle().transaction().execute(trx => mergeFlywheelDemand(trx, agentId, merge))
  }

  private async state(trx: Kysely<FlywheelTables>, agentId: string, now: number): Promise<FlywheelAgentState> {
    const agent = await trx.selectFrom('flywheel_agents').selectAll().where('agent_id', '=', agentId).executeTakeFirstOrThrow()
    return flywheelAgentStateOf(agent, (await liveFlywheelReservations(trx, now)).get(agentId) ?? 0, now)
  }

  // A skill that left keeps its row, disabled, so the turns counted under it keep their capability.
  private async syncBuiltCapabilities(trx: Kysely<FlywheelTables>, agent: FlywheelAgentSync): Promise<void> {
    const { agentId, now } = agent
    for (const skill of agent.skills) {
      const row = {
        agent_id: agentId, capability_id: skill.capabilityId, kind: 'built', enabled: 1,
        skill: skill.skill ?? null, name: skill.name, description: skill.description,
        merged_into: null, created_at: now, updated_at: now,
      }
      assertFlywheelTextFits('flywheel_capabilities', row)
      await this.database.datasource.upsert(trx, { table: 'flywheel_capabilities', row, key: ['agent_id', 'capability_id'], update: ['kind', 'enabled', 'skill', 'name', 'description', 'updated_at'] })
    }
    let left = trx.updateTable('flywheel_capabilities').set({ enabled: 0, updated_at: now }).where('agent_id', '=', agentId).where('kind', '=', 'built').where('enabled', '=', 1)
    if (agent.skills.length > 0) left = left.where('capability_id', 'not in', agent.skills.map(skill => skill.capabilityId))
    await left.execute()
  }
}
