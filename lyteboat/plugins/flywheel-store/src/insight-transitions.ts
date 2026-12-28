/**
 * The turns of a span that came to one capability right after another of the
 * same session, against the turns that came to it with no capability before
 * them.
 * @module @lyteboat/flywheel-store/insight-transitions
 */

import type { FlywheelInsightTransition } from '@lyteboat/contracts/flywheel'
import type { FlywheelInsightCapabilityIndex } from './insight-capability-index.ts'
import { FlywheelScoreTally } from './insight-score-summary.ts'
import { compareFlywheelText } from './insight-text-order.ts'
import type { FlywheelInsightTurn } from './insight-turn-rows.ts'

/** The turns of one pair of capabilities. */
interface FlywheelTransitionTally {
  fromCapabilityId: string
  toCapabilityId: string
  scores: FlywheelScoreTally
  contextLossCount: number
}

/**
 * @param turns - the span's judged turns.
 * @param capabilities - the agent's capabilities.
 * @returns the transitions between two different capabilities, the most turns first, then by the two names.
 */
export function flywheelInsightTransitionsOf(turns: readonly FlywheelInsightTurn[], capabilities: FlywheelInsightCapabilityIndex): FlywheelInsightTransition[] {
  const pairs = new Map<string, FlywheelTransitionTally>()
  const baselines = new Map<string, FlywheelScoreTally>()
  for (const turn of turns) {
    if (turn.capabilityId === undefined) continue
    if (turn.priorCapabilityId === undefined) {
      const baseline = baselines.get(turn.capabilityId) ?? new FlywheelScoreTally()
      baselines.set(turn.capabilityId, baseline)
      baseline.add(turn.score)
      continue
    }
    if (turn.priorCapabilityId === turn.capabilityId) continue
    const pairKey = JSON.stringify([turn.priorCapabilityId, turn.capabilityId])
    const pair = pairs.get(pairKey) ?? { fromCapabilityId: turn.priorCapabilityId, toCapabilityId: turn.capabilityId, scores: new FlywheelScoreTally(), contextLossCount: 0 }
    pairs.set(pairKey, pair)
    pair.scores.add(turn.score)
    if (turn.contextLost) pair.contextLossCount += 1
  }
  const transitions = [...pairs.values()].map((pair): FlywheelInsightTransition => {
    const scores = pair.scores.summary()
    const targetBaseline = (baselines.get(pair.toCapabilityId) ?? new FlywheelScoreTally()).summary()
    return {
      fromCapabilityId: pair.fromCapabilityId,
      fromName: capabilities.nameOf(pair.fromCapabilityId),
      toCapabilityId: pair.toCapabilityId,
      toName: capabilities.nameOf(pair.toCapabilityId),
      scores,
      targetBaseline,
      baselineDelta: scores.mean === null || targetBaseline.mean === null ? null : scores.mean - targetBaseline.mean,
      contextLossCount: pair.contextLossCount,
    }
  })
  return transitions.sort((a, b) => b.scores.totalCount - a.scores.totalCount
    || compareFlywheelText(a.fromName, b.fromName) || compareFlywheelText(a.toName, b.toName)
    || compareFlywheelText(a.fromCapabilityId, b.fromCapabilityId) || compareFlywheelText(a.toCapabilityId, b.toCapabilityId))
}
