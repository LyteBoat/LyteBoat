/**
 * Merging a candidate capability into another capability: the one write, and
 * the rules a merge must meet. Judged turns are not rewritten; the statistics
 * resolve a merged candidate to its target when they read.
 *
 * A merge reads the source and the target and then writes. That is safe
 * where write transactions run one after another, as on SQLite. A dialect
 * that runs them side by side must lock the two rows it reads (`for
 * update`): without the lock, two opposite merges committed together point
 * the candidates at each other.
 * @module @lyteboat/flywheel-store/demand-merge
 */

import type { Kysely } from 'kysely'
import type { FlywheelCapabilitiesTable, FlywheelTables } from './flywheel-tables.ts'

/** Which candidate to merge away, and into what. */
export interface FlywheelDemandMerge {
  sourceCapabilityId: string
  targetCapabilityId: string
  now: number
}

/**
 * Whether a merge was made. `source_not_found`: the agent has no such
 * candidate, or it is already merged; `invalid_target`: the target is the
 * source, is not the agent's, is itself merged away, or is a built capability
 * whose skill left the agent.
 */
export type FlywheelDemandMergeOutcome =
  | { ok: true }
  | { ok: false; reason: 'source_not_found' | 'invalid_target' }

/**
 * Merge one candidate capability of an agent into another capability.
 * Candidates already merged into the source are pointed at the target, so no
 * capability is ever merged into a merged one.
 * @param trx - the transaction the merge is written in.
 * @param agentId - the agent.
 * @param merge - the candidate, its target, and the time.
 * @returns whether it was merged, or why not; nothing is written when not.
 */
export async function mergeFlywheelDemand(trx: Kysely<FlywheelTables>, agentId: string, merge: FlywheelDemandMerge): Promise<FlywheelDemandMergeOutcome> {
  const { sourceCapabilityId, targetCapabilityId, now } = merge
  const capabilityRow = (capabilityId: string): Promise<Pick<FlywheelCapabilitiesTable, 'kind' | 'enabled' | 'merged_into'> | undefined> =>
    trx.selectFrom('flywheel_capabilities').select(['kind', 'enabled', 'merged_into']).where('agent_id', '=', agentId).where('capability_id', '=', capabilityId).executeTakeFirst()
  const source = await capabilityRow(sourceCapabilityId)
  if (source === undefined || source.kind !== 'candidate' || source.merged_into !== null) return { ok: false, reason: 'source_not_found' }
  if (targetCapabilityId === sourceCapabilityId) return { ok: false, reason: 'invalid_target' }
  const target = await capabilityRow(targetCapabilityId)
  if (target === undefined || target.merged_into !== null || (target.kind === 'built' && target.enabled !== 1)) return { ok: false, reason: 'invalid_target' }
  await trx.updateTable('flywheel_capabilities')
    .set({ merged_into: targetCapabilityId, updated_at: now })
    .where('agent_id', '=', agentId)
    .where(({ eb, or }) => or([eb('capability_id', '=', sourceCapabilityId), eb('merged_into', '=', sourceCapabilityId)]))
    .execute()
  return { ok: true }
}
