/**
 * The conditions a list of judged turns is narrowed by, decided over the
 * turns as the statistics fold them, with the statistics' own rules: a
 * turn's funnel stage is the funnel's, its anomalies are the anomalies', and
 * its capabilities are resolved through every merge. So a figure of the
 * statistics equals the count of the list it opens. Three conditions are not
 * decided here, since a folded turn does not carry what they read:
 * `verification` and `search` (columns of the evaluation and its long text)
 * and `review` (the turn's review turns).
 * @module @lyteboat/flywheel-store/turn-filter
 */

import { FLYWHEEL_GOOD_MIN_SCORE, FLYWHEEL_LOW_SCORE_BELOW } from '@lyteboat/contracts/flywheel'
import type { FlywheelInsightAnomaly, FlywheelTurnFilter, FlywheelTurnQuality } from '@lyteboat/contracts/flywheel'
import { flywheelInsightAnomaliesOf } from './insight-anomalies.ts'
import type { FlywheelInsightCapabilityIndex } from './insight-capability-index.ts'
import { flywheelFunnelStageOf } from './insight-funnel.ts'
import type { FlywheelInsightTurn } from './insight-turn-rows.ts'

type FlywheelTurnCondition = (turn: FlywheelInsightTurn) => boolean

function flywheelTurnQualityOf(score: number | null): FlywheelTurnQuality {
  if (score === null) return 'unscored'
  if (score >= FLYWHEEL_GOOD_MIN_SCORE) return 'high'
  return score < FLYWHEEL_LOW_SCORE_BELOW ? 'low' : 'medium'
}

// The anomalies of one turn are the kinds the statistics count it under, so the rule has one home.
function isFlywheelTurnAnomaly(turn: FlywheelInsightTurn, key: FlywheelInsightAnomaly['key']): boolean {
  return flywheelInsightAnomaliesOf([turn]).some(anomaly => anomaly.key === key)
}

function capabilityConditions(filter: FlywheelTurnFilter, capabilities: FlywheelInsightCapabilityIndex): FlywheelTurnCondition[] {
  const conditions: FlywheelTurnCondition[] = []
  if (filter.capabilityId !== undefined) {
    const wanted = capabilities.canonicalId(filter.capabilityId)
    conditions.push(turn => turn.capabilityId === wanted)
  }
  if (filter.priorCapabilityId !== undefined) {
    const wanted = capabilities.canonicalId(filter.priorCapabilityId)
    conditions.push(turn => turn.priorCapabilityId === wanted)
  }
  if (filter.demandCapabilityId !== undefined) {
    const wanted = capabilities.canonicalId(filter.demandCapabilityId)
    conditions.push(turn => turn.newDemandCapabilityId === wanted)
  }
  return conditions
}

/**
 * @param filter - the conditions; `verification`, `search`, and `review` are left to the caller.
 * @param capabilities - the agent's capabilities.
 * @returns whether a judged turn meets every condition given.
 */
export function flywheelTurnFilterPredicate(filter: FlywheelTurnFilter, capabilities: FlywheelInsightCapabilityIndex): FlywheelTurnCondition {
  const conditions = capabilityConditions(filter, capabilities)
  const { quality, stage, outcome, position, anomaly, notAnomaly } = filter
  if (quality !== undefined) conditions.push(turn => flywheelTurnQualityOf(turn.score) === quality)
  if (stage !== undefined) conditions.push(turn => flywheelFunnelStageOf(turn, capabilities) === stage)
  if (filter.clarification === true) conditions.push(turn => turn.clarification)
  if (filter.contextLoss === true) conditions.push(turn => turn.contextLost)
  if (filter.newDemand === true) conditions.push(turn => turn.newDemandCapabilityId !== undefined)
  if (filter.handoff === true) conditions.push(turn => turn.handoff !== undefined)
  if (outcome !== undefined) conditions.push(turn => (outcome === 'rejected' ? turn.rejected : turn.runError))
  if (position !== undefined) conditions.push(turn => turn.firstTurn === (position === 'first'))
  if (anomaly !== undefined) conditions.push(turn => isFlywheelTurnAnomaly(turn, anomaly))
  if (notAnomaly !== undefined) conditions.push(turn => !isFlywheelTurnAnomaly(turn, notAnomaly))
  return turn => conditions.every(condition => condition(turn))
}
