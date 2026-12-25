/**
 * An agent's capabilities as the statistics read them: every id a judged turn
 * carries resolves to the capability it counts under, through every merge,
 * and a capability is named by its row.
 * @module @lyteboat/flywheel-store/insight-capability-index
 */

import type { Kysely } from 'kysely'
import { FlywheelCapabilityDirectory, readFlywheelCapabilityRows } from './capability-rows.ts'
import type { FlywheelCapabilitiesTable, FlywheelTables } from './flywheel-tables.ts'

/** One agent's capabilities, for the statistics over its judged turns. */
export class FlywheelInsightCapabilityIndex {
  private readonly directory: FlywheelCapabilityDirectory
  private readonly byId: Map<string, FlywheelCapabilitiesTable>

  /** @param rows - the agent's capability rows, built ones first, then by name. */
  constructor(private readonly rows: readonly FlywheelCapabilitiesTable[]) {
    this.directory = new FlywheelCapabilityDirectory(rows)
    this.byId = new Map(rows.map(row => [row.capability_id, row]))
  }

  /** The capabilities that are not merged away, built ones first, then by name. */
  get unmerged(): FlywheelCapabilitiesTable[] {
    return this.rows.filter(row => row.merged_into === null)
  }

  /**
   * @param capabilityId - a capability id of an evaluation row.
   * @returns the capability it counts under, or undefined when the row names none.
   */
  canonicalId(capabilityId: string | null): string | undefined {
    return capabilityId === null ? undefined : this.directory.canonicalId(capabilityId)
  }

  /**
   * @param capabilityId - a capability.
   * @returns its row, or undefined when the agent has no such capability.
   */
  rowOf(capabilityId: string): FlywheelCapabilitiesTable | undefined {
    return this.byId.get(capabilityId)
  }

  /**
   * @param capabilityId - a capability.
   * @returns its name; the id itself when the agent has no such capability.
   */
  nameOf(capabilityId: string): string {
    return this.byId.get(capabilityId)?.name ?? capabilityId
  }

  /**
   * @param capabilityId - a capability, or none.
   * @returns whether it is one of the agent's built capabilities, enabled or not.
   */
  isBuilt(capabilityId: string | undefined): boolean {
    return capabilityId !== undefined && this.byId.get(capabilityId)?.kind === 'built'
  }
}

/**
 * @param db - the handle.
 * @param agentId - the agent.
 * @returns its capabilities; none for an agent the store does not know.
 */
export async function readFlywheelInsightCapabilityIndex(db: Kysely<FlywheelTables>, agentId: string): Promise<FlywheelInsightCapabilityIndex> {
  return new FlywheelInsightCapabilityIndex(await readFlywheelCapabilityRows(db, agentId))
}
