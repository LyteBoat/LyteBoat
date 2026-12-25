/**
 * Merging a candidate capability into another capability: the one write, and
 * the rules a merge must meet. Judged turns are not rewritten; the statistics
 * resolve a merged candidate to its target when they read.
 * @module @lyteboat/flywheel-store/demand-merge
 */

import type { Kysely } from 'kysely'
import type { FlywheelTables } from './flywheel-tables.ts'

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
export async function mergeFlywheelDemand(_trx: Kysely<FlywheelTables>, _agentId: string, _merge: FlywheelDemandMerge): Promise<FlywheelDemandMergeOutcome> {
  throw new Error('not implemented')
}
