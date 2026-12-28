/**
 * Each capability's standing over a span of days: the scores of the turns it
 * answered, how often it asked for clarification, and its quadrant. A turn
 * that was turned away or failed to run reached no capability and counts
 * under none.
 * @module @lyteboat/flywheel-store/insight-capabilities
 */

import { FLYWHEEL_BOTTLENECK_MEAN_BELOW, FLYWHEEL_BOTTLENECK_RATE_MIN } from '@lyteboat/contracts/flywheel'
import type { FlywheelBottleneckReason, FlywheelCapabilityQuadrant, FlywheelInsightCapability, FlywheelScoreSummary } from '@lyteboat/contracts/flywheel'
import type { FlywheelInsightCapabilityIndex } from './insight-capability-index.ts'
import { FlywheelScoreTally } from './insight-score-summary.ts'
import type { FlywheelInsightTurn } from './insight-turn-rows.ts'

/** What a span's turns add up to for one capability. */
interface FlywheelCapabilityTally {
  scores: FlywheelScoreTally
  clarificationCount: number
  contextLossCount: number
}

function flywheelCapabilityTalliesOf(turns: readonly FlywheelInsightTurn[], capabilities: FlywheelInsightCapabilityIndex): Map<string, FlywheelCapabilityTally> {
  const tallies = new Map<string, FlywheelCapabilityTally>()
  const tallyOf = (capabilityId: string): FlywheelCapabilityTally => {
    let tally = tallies.get(capabilityId)
    if (tally === undefined) {
      tally = { scores: new FlywheelScoreTally(), clarificationCount: 0, contextLossCount: 0 }
      tallies.set(capabilityId, tally)
    }
    return tally
  }
  for (const turn of turns) {
    if (turn.capabilityId !== undefined && !turn.rejected && !turn.runError) {
      const tally = tallyOf(turn.capabilityId)
      tally.scores.add(turn.score)
      if (turn.contextLost) tally.contextLossCount += 1
    }
    // A clarification counts against the built capability it was asked for, which need not be the turn's primary one.
    if (turn.clarification && turn.clarificationCapabilityId !== undefined && capabilities.isBuilt(turn.clarificationCapabilityId)) tallyOf(turn.clarificationCapabilityId).clarificationCount += 1
  }
  return tallies
}

function flywheelBottleneckReasonsOf(scores: FlywheelScoreSummary, clarificationCount: number): FlywheelBottleneckReason[] {
  const reasons: FlywheelBottleneckReason[] = []
  if (scores.mean !== null && scores.mean < FLYWHEEL_BOTTLENECK_MEAN_BELOW) reasons.push('low_mean')
  if (scores.scoredCount > 0 && scores.lowCount / scores.scoredCount >= FLYWHEEL_BOTTLENECK_RATE_MIN) reasons.push('low_rate')
  if (clarificationCount / scores.totalCount >= FLYWHEEL_BOTTLENECK_RATE_MIN) reasons.push('clarification_rate')
  return reasons
}

/**
 * @param turns - the span's judged turns.
 * @param capabilities - the agent's capabilities.
 * @returns every capability that is not merged away, built ones first, then by name; a candidate no turn of the span counts under is left out.
 */
export function flywheelInsightCapabilitiesOf(turns: readonly FlywheelInsightTurn[], capabilities: FlywheelInsightCapabilityIndex): FlywheelInsightCapability[] {
  const tallies = flywheelCapabilityTalliesOf(turns, capabilities)
  const listed: FlywheelInsightCapability[] = []
  for (const row of capabilities.unmerged) {
    const tally = tallies.get(row.capability_id)
    const scores = (tally?.scores ?? new FlywheelScoreTally()).summary()
    if (row.kind !== 'built' && scores.totalCount === 0) continue
    const clarificationCount = tally?.clarificationCount ?? 0
    const bottleneckReasons = row.enabled === 1 && scores.totalCount > 0 ? flywheelBottleneckReasonsOf(scores, clarificationCount) : []
    let quadrant: FlywheelCapabilityQuadrant = 'core_value'
    if (row.enabled !== 1) quadrant = 'disabled'
    else if (scores.totalCount === 0) quadrant = 'idle_built'
    else if (bottleneckReasons.length > 0) quadrant = 'bottleneck'
    listed.push({
      capabilityId: row.capability_id,
      ...(row.skill === null ? {} : { skill: row.skill }),
      name: row.name,
      kind: row.kind === 'built' ? 'built' : 'candidate',
      enabled: row.enabled === 1,
      quadrant,
      bottleneckReasons,
      clarificationCount,
      clarificationRate: scores.totalCount === 0 ? 0 : clarificationCount / scores.totalCount,
      contextLossCount: tally?.contextLossCount ?? 0,
      scores,
    })
  }
  return listed
}

/**
 * @param listed - a span's capabilities.
 * @param quadrant - a quadrant.
 * @returns how many built capabilities stand in it.
 */
export function countFlywheelBuiltCapabilities(listed: readonly FlywheelInsightCapability[], quadrant: FlywheelCapabilityQuadrant): number {
  return listed.filter(capability => capability.kind === 'built' && capability.quadrant === quadrant).length
}
