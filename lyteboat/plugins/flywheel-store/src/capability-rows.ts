/**
 * An agent's capabilities as rows: how a row reads back, how a name a judge
 * wrote resolves to a capability id, and the candidate a new demand is
 * counted under. A candidate merged into another capability counts as that one.
 * @module @lyteboat/flywheel-store/capability-rows
 */

import { createHash } from 'node:crypto'
import type { Kysely } from 'kysely'
import type { FlywheelCapability } from '@lyteboat/contracts/flywheel'
import type { DatasourceSql } from '@lyteboat/datasource-sql'
import { assertFlywheelTextFits } from './flywheel-column-lengths.ts'
import type { FlywheelCapabilitiesTable, FlywheelTables } from './flywheel-tables.ts'

const CANDIDATE_LABEL_MAX_CHARS = 120

/**
 * @param row - a capability's row.
 * @returns the capability.
 */
export function flywheelCapabilityOf(row: FlywheelCapabilitiesTable): FlywheelCapability {
  return {
    agentId: row.agent_id,
    capabilityId: row.capability_id,
    kind: row.kind === 'built' ? 'built' : 'candidate',
    ...(row.skill === null ? {} : { skill: row.skill }),
    name: row.name,
    description: row.description,
    enabled: row.enabled === 1,
    ...(row.merged_into === null ? {} : { mergedInto: row.merged_into }),
  }
}

/** An agent's capabilities, to resolve the names a judging uses. */
export class FlywheelCapabilityDirectory {
  private readonly byId: Map<string, FlywheelCapabilitiesTable>

  constructor(private readonly rows: readonly FlywheelCapabilitiesTable[]) {
    this.byId = new Map(rows.map(row => [row.capability_id, row]))
  }

  /**
   * @param name - a capability's name, as a judge wrote it.
   * @returns the id it counts under, or undefined when the agent has no capability of that name.
   */
  idOfName(name: string | undefined): string | undefined {
    if (name === undefined) return undefined
    const named = this.rows.filter(row => row.name === name)
    // A skill that left and a new one, or a skill and a candidate, can share a name: the one in use wins.
    const row = named.find(candidate => candidate.kind === 'built' && candidate.enabled === 1)
      ?? named.find(candidate => candidate.enabled === 1)
      ?? named[0]
    return row === undefined ? undefined : this.canonicalId(row.capability_id)
  }

  /**
   * @param capabilityId - a capability.
   * @returns the capability it was merged into, through every merge; itself when it was not merged.
   */
  canonicalId(capabilityId: string): string {
    let current = capabilityId
    const seen = new Set<string>()
    for (;;) {
      const target = this.byId.get(current)?.merged_into
      if (target === undefined || target === null || seen.has(target)) return current
      seen.add(current)
      current = target
    }
  }
}

/**
 * @param db - the handle, or a transaction on it.
 * @param agentId - the agent.
 * @returns its capabilities' rows, built ones first, then by name.
 */
export async function readFlywheelCapabilityRows(db: Kysely<FlywheelTables>, agentId: string): Promise<FlywheelCapabilitiesTable[]> {
  return db.selectFrom('flywheel_capabilities').selectAll().where('agent_id', '=', agentId).orderBy('kind').orderBy('name').orderBy('capability_id').execute()
}

/**
 * Make sure the candidate capability of a new demand exists: the same label
 * is the same candidate, and one already there keeps its text.
 * @param trx - the transaction of the evaluation's write.
 * @param datasource - the datasource, for the insert-or-keep.
 * @param agentId - the agent.
 * @param demand - the demand's label and goal.
 * @param now - the time.
 * @returns the candidate's row, as it would be inserted.
 */
export async function ensureFlywheelCandidate(trx: Kysely<FlywheelTables>, datasource: DatasourceSql, agentId: string, demand: { label: string; goal: string }, now: number): Promise<FlywheelCapabilitiesTable> {
  const label = demand.label.split(/\s+/u).filter(part => part !== '').join(' ').slice(0, CANDIDATE_LABEL_MAX_CHARS)
  const row: FlywheelCapabilitiesTable = {
    agent_id: agentId,
    capability_id: `candidate-${createHash('sha256').update(label).digest('hex').slice(0, 32)}`,
    kind: 'candidate',
    enabled: 1,
    skill: null,
    name: label,
    description: demand.goal.trim(),
    merged_into: null,
    created_at: now,
    updated_at: now,
  }
  assertFlywheelTextFits('flywheel_capabilities', row)
  await datasource.upsert(trx, { table: 'flywheel_capabilities', row, key: ['agent_id', 'capability_id'], update: [] })
  return row
}
