/**
 * How the sessions of a span moved between capabilities: how long they ran,
 * the paths they took, and what they started and ended with. A session is
 * one session however many days of the span it has turns in.
 * @module @lyteboat/flywheel-store/insight-paths
 */

import type { FlywheelInsightPath, FlywheelInsightPaths, FlywheelInsightSessionDepth, FlywheelInsightShare } from '@lyteboat/contracts/flywheel'
import type { FlywheelInsightCapabilityIndex } from './insight-capability-index.ts'
import { flywheelMeanOf } from './insight-score-summary.ts'
import { compareFlywheelText } from './insight-text-order.ts'
import { flywheelInsightSessionsOf, type FlywheelInsightTurn } from './insight-turn-rows.ts'

const TOP_PATHS = 20
const TOP_ENTRIES = 6

/** The turns at one step of a path. */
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

/** The steps of one session: its primary capabilities in turn order, a run of the same capability as one step. */
function flywheelPathStepsOf(session: readonly FlywheelInsightTurn[]): FlywheelPathStep[] {
  const steps: FlywheelPathStep[] = []
  for (const turn of session) {
    if (turn.capabilityId === undefined) continue
    let step = steps.at(-1)
    if (step?.capabilityId !== turn.capabilityId) {
      step = { capabilityId: turn.capabilityId, scoredCount: 0, scoreSum: 0, contextLossCount: 0 }
      steps.push(step)
    }
    if (turn.score !== null) {
      step.scoredCount += 1
      step.scoreSum += turn.score
    }
    if (turn.contextLost) step.contextLossCount += 1
  }
  return steps
}

function addFlywheelPathSession(tally: FlywheelPathTally, steps: readonly FlywheelPathStep[]): void {
  tally.sessionCount += 1
  for (const [index, step] of steps.entries()) {
    const total = tally.steps[index]
    if (total === undefined) continue
    total.scoredCount += step.scoredCount
    total.scoreSum += step.scoreSum
    total.contextLossCount += step.contextLossCount
  }
}

function flywheelSharesOf(counts: ReadonlyMap<string, number>, capabilities: FlywheelInsightCapabilityIndex, limit?: number): FlywheelInsightShare[] {
  let total = 0
  for (const count of counts.values()) total += count
  return [...counts]
    .sort(([idA, countA], [idB, countB]) => countB - countA || compareFlywheelText(idA, idB))
    .slice(0, limit)
    .map(([capabilityId, count]) => ({ capabilityId, name: capabilities.nameOf(capabilityId), count, share: count / total }))
}

/**
 * @param turns - the span's judged turns, each session's together and in turn order.
 * @param capabilities - the agent's capabilities.
 * @returns the twenty paths the most sessions took (ties by path key), the six capabilities the most sessions started with, and what sessions ended with; a session none of whose turns has a primary capability is in none of them.
 */
export function flywheelInsightPathsOf(turns: readonly FlywheelInsightTurn[], capabilities: FlywheelInsightCapabilityIndex): Pick<FlywheelInsightPaths, 'paths' | 'entryDistribution' | 'exitDistribution'> {
  const tallies = new Map<string, FlywheelPathTally>()
  const entries = new Map<string, number>()
  const exits = new Map<string, number>()
  for (const session of flywheelInsightSessionsOf(turns)) {
    const steps = flywheelPathStepsOf(session)
    const first = steps[0]
    const last = steps.at(-1)
    if (first === undefined || last === undefined) continue
    entries.set(first.capabilityId, (entries.get(first.capabilityId) ?? 0) + 1)
    exits.set(last.capabilityId, (exits.get(last.capabilityId) ?? 0) + 1)
    const pathKey = steps.map(step => step.capabilityId).join(' -> ')
    const tally = tallies.get(pathKey) ?? { sessionCount: 0, steps: steps.map(step => ({ capabilityId: step.capabilityId, scoredCount: 0, scoreSum: 0, contextLossCount: 0 })) }
    tallies.set(pathKey, tally)
    addFlywheelPathSession(tally, steps)
  }
  const paths = [...tallies]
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
  return { paths, entryDistribution: flywheelSharesOf(entries, capabilities, TOP_ENTRIES), exitDistribution: flywheelSharesOf(exits, capabilities) }
}
