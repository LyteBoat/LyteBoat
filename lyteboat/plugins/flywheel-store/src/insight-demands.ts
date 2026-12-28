/**
 * The new demands of a span of days: per capability the demand counts under,
 * its turns and the sessions they are in. A candidate merged into another
 * capability counts under that one.
 * @module @lyteboat/flywheel-store/insight-demands
 */

import type { FlywheelInsightDemand } from '@lyteboat/contracts/flywheel'
import type { FlywheelInsightCapabilityIndex } from './insight-capability-index.ts'
import { compareFlywheelText } from './insight-text-order.ts'
import type { FlywheelInsightTurn } from './insight-turn-rows.ts'

/**
 * @param turns - the span's judged turns.
 * @param capabilities - the agent's capabilities.
 * @returns the demands, the most turns first, then by name; a session counts once per demand however many days it crosses.
 */
export function flywheelInsightDemandsOf(turns: readonly FlywheelInsightTurn[], capabilities: FlywheelInsightCapabilityIndex): FlywheelInsightDemand[] {
  const tallies = new Map<string, { turnCount: number; sessionIds: Set<string> }>()
  for (const turn of turns) {
    if (turn.newDemandCapabilityId === undefined) continue
    const tally = tallies.get(turn.newDemandCapabilityId) ?? { turnCount: 0, sessionIds: new Set<string>() }
    tallies.set(turn.newDemandCapabilityId, tally)
    tally.turnCount += 1
    tally.sessionIds.add(turn.sessionId)
  }
  return [...tallies]
    .map(([capabilityId, tally]): FlywheelInsightDemand => ({ capabilityId, name: capabilities.nameOf(capabilityId), turnCount: tally.turnCount, sessionCount: tally.sessionIds.size }))
    .sort((a, b) => b.turnCount - a.turnCount || compareFlywheelText(a.name, b.name) || compareFlywheelText(a.capabilityId, b.capabilityId))
}
