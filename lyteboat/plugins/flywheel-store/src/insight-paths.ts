/**
 * How the sessions of a span moved between capabilities: how long they ran
 * and the paths they took. A session is one session however many days of the
 * span it has turns in.
 * @module @lyteboat/flywheel-store/insight-paths
 */

import type { FlywheelInsightPath, FlywheelInsightSessionDepth } from '@lyteboat/contracts/flywheel'
import type { FlywheelInsightCapabilityIndex } from './insight-capability-index.ts'
import { flywheelMeanOf } from './insight-score-summary.ts'
import { compareFlywheelText } from './insight-text-order.ts'
import { flywheelInsightSessionsOf, type FlywheelInsightTurn } from './insight-turn-rows.ts'

const TOP_PATHS = 20

/** The turns the sessions of one path have at one step. */
interface FlywheelPathStep {
  capabilityId: string
  scoredCount: number
  scoreSum: number
  contextLossCount: number
}

/** The sessions that took one path. */
interface FlywheelPathTally {
  sessionCount: number
  steps: FlywheelPathStep[]
}

/**
 * @param turns - the span's judged turns, each session's together.
 * @returns how many sessions the span has, and how many of them have one turn or more.
 */
export function flywheelInsightSessionDepthOf(turns: readonly FlywheelInsightTurn[]): FlywheelInsightSessionDepth {
  const sessions = flywheelInsightSessionsOf(turns)
  const singleTurnSessions = sessions.filter(session => session.length === 1).length
  const multiTurnSessions = sessions.length - singleTurnSessions
  return {
    totalSessions: sessions.length,
    singleTurnSessions,
    multiTurnSessions,
    multiTurnRate: sessions.length === 0 ? 0 : multiTurnSessions / sessions.length,
    singleTurnDropoffRate: sessions.length === 0 ? 0 : singleTurnSessions / sessions.length,
  }
}

/**
 * @param turns - the span's judged turns, each session's together and in turn order.
 * @param capabilities - the agent's capabilities.
 * @returns the twenty paths the most sessions took, ties by path key; a turn without a primary capability is no step, and a session without such a turn has no path.
 */
export function flywheelInsightPathsOf(turns: readonly FlywheelInsightTurn[], capabilities: FlywheelInsightCapabilityIndex): FlywheelInsightPath[] {
  const tallies = new Map<string, FlywheelPathTally>()
  for (const session of flywheelInsightSessionsOf(turns)) {
    const steps = session.flatMap(turn => turn.capabilityId === undefined ? [] : [{ capabilityId: turn.capabilityId, turn }])
    if (steps.length === 0) continue
    const pathKey = steps.map(step => step.capabilityId).join(' -> ')
    const tally = tallies.get(pathKey) ?? { sessionCount: 0, steps: steps.map(({ capabilityId }) => ({ capabilityId, scoredCount: 0, scoreSum: 0, contextLossCount: 0 })) }
    tallies.set(pathKey, tally)
    tally.sessionCount += 1
    for (const [index, { turn }] of steps.entries()) {
      const step = tally.steps[index]
      if (step === undefined) continue
      if (turn.score !== null) {
        step.scoredCount += 1
        step.scoreSum += turn.score
      }
      if (turn.contextLost) step.contextLossCount += 1
    }
  }
  return [...tallies]
    .sort(([keyA, a], [keyB, b]) => b.sessionCount - a.sessionCount || compareFlywheelText(keyA, keyB))
    .slice(0, TOP_PATHS)
    .map(([pathKey, tally]): FlywheelInsightPath => ({
      pathKey,
      label: tally.steps.map(step => capabilities.nameOf(step.capabilityId)).join(' → '),
      sessionCount: tally.sessionCount,
      nodes: tally.steps.map((step, index) => ({
        step: index + 1,
        capabilityId: step.capabilityId,
        name: capabilities.nameOf(step.capabilityId),
        scoredCount: step.scoredCount,
        mean: flywheelMeanOf(step.scoreSum, step.scoredCount),
        contextLossCount: step.contextLossCount,
      })),
    }))
}
