/**
 * Where a span's judged turns ended up: the totals over all of them, and the
 * funnel, in which each turn stands in exactly one stage.
 * @module @lyteboat/flywheel-store/insight-funnel
 */

import { FLYWHEEL_GOOD_MIN_SCORE, FLYWHEEL_LOW_SCORE_BELOW } from '@lyteboat/contracts/flywheel'
import type { FlywheelInsightAlignment, FlywheelInsightFunnel } from '@lyteboat/contracts/flywheel'
import type { FlywheelInsightCapabilityIndex } from './insight-capability-index.ts'
import { flywheelMeanOf } from './insight-score-summary.ts'
import type { FlywheelInsightTurn } from './insight-turn-rows.ts'

type FlywheelFunnelStage = 'rejected' | 'run_error' | 'new_demand' | 'unmatched' | 'context_loss' | 'clarifying' | 'low_score' | 'delivered'

/**
 * @param turn - a judged turn.
 * @param capabilities - the agent's capabilities.
 * @returns the stage of the turn: the first that holds, in the order the funnel loses turns.
 */
export function flywheelFunnelStageOf(turn: FlywheelInsightTurn, capabilities: FlywheelInsightCapabilityIndex): FlywheelFunnelStage {
  if (turn.rejected) return 'rejected'
  if (turn.runError) return 'run_error'
  if (turn.newDemandCapabilityId !== undefined) return 'new_demand'
  if (!capabilities.isBuilt(turn.capabilityId)) return 'unmatched'
  if (turn.contextLost) return 'context_loss'
  if (turn.clarifying) return 'clarifying'
  if (turn.score !== null && turn.score < FLYWHEEL_LOW_SCORE_BELOW) return 'low_score'
  return 'delivered'
}

/**
 * @param turns - the span's judged turns.
 * @param capabilities - the agent's capabilities.
 * @returns the funnel: each turn in one stage, and the levels the stages leave.
 */
export function flywheelInsightFunnelOf(turns: readonly FlywheelInsightTurn[], capabilities: FlywheelInsightCapabilityIndex): FlywheelInsightFunnel {
  const stages: Record<FlywheelFunnelStage, number> = { rejected: 0, run_error: 0, new_demand: 0, unmatched: 0, context_loss: 0, clarifying: 0, low_score: 0, delivered: 0 }
  let highQualityTurns = 0
  for (const turn of turns) {
    const stage = flywheelFunnelStageOf(turn, capabilities)
    stages[stage] += 1
    if (stage === 'delivered' && turn.score !== null && turn.score >= FLYWHEEL_GOOD_MIN_SCORE) highQualityTurns += 1
  }
  const acceptedTurns = turns.length - stages.rejected - stages.run_error
  return {
    evaluatedTurns: turns.length,
    rejectedTurns: stages.rejected,
    runErrorTurns: stages.run_error,
    acceptedTurns,
    newDemandTurns: stages.new_demand,
    unmatchedTurns: stages.unmatched,
    matchedTurns: acceptedTurns - stages.new_demand - stages.unmatched,
    contextLossTurns: stages.context_loss,
    clarifyingTurns: stages.clarifying,
    lowScoreTurns: stages.low_score,
    deliveredTurns: stages.delivered,
    highQualityTurns,
  }
}

/**
 * @param turns - the span's judged turns.
 * @returns the counts over all of them, whatever stage each stands in.
 */
export function flywheelInsightTotalsOf(turns: readonly FlywheelInsightTurn[]): FlywheelInsightAlignment['totals'] {
  const totals = { evaluatedTurns: turns.length, scoredTurns: 0, lowScoreTurns: 0, clarificationTurns: 0, newDemandTurns: 0, contextLossTurns: 0, verificationFailedTurns: 0 }
  let scoreSum = 0
  for (const turn of turns) {
    if (turn.score !== null) {
      totals.scoredTurns += 1
      scoreSum += turn.score
      if (turn.score < FLYWHEEL_LOW_SCORE_BELOW) totals.lowScoreTurns += 1
    }
    if (turn.clarification) totals.clarificationTurns += 1
    if (turn.newDemandCapabilityId !== undefined) totals.newDemandTurns += 1
    if (turn.contextLost) totals.contextLossTurns += 1
    if (turn.verificationFailed) totals.verificationFailedTurns += 1
  }
  return { ...totals, mean: flywheelMeanOf(scoreSum, totals.scoredTurns) }
}
