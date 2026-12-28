/**
 * The conditions each 「明细」 link of 能力雷达 and 用户心智 opens 对话明细
 * with: the turns of a capability, of a kind of turned-away request, of a new
 * demand, of a switch between two capabilities, of a path, and of a node of
 * the flow chart. Each asks for the turns the figure beside the link counts.
 * @module @lyteboat/studio-web/client/studio-insight-turn-links
 */

import type { FlywheelInsightPath, FlywheelTurnFilter } from '@lyteboat/contracts/flywheel'

/**
 * The turned-away turns by kind, as 未受理 counts them: turned away on a
 * session's first turn or a later one and not found wrong, or found wrongly
 * turned away.
 */
export const STUDIO_INSIGHT_REJECTION_TURN_FILTERS = {
  misdispatch: { outcome: 'rejected', position: 'first', notAnomaly: 'false_rejection' },
  normalSwitch: { outcome: 'rejected', position: 'followup', notAnomaly: 'false_rejection' },
  falseRejection: { outcome: 'rejected', anomaly: 'false_rejection' },
} as const satisfies Record<string, FlywheelTurnFilter>

/** The turns whose primary capability is this one. */
export function studioInsightCapabilityTurnFilter(capabilityId: string): FlywheelTurnFilter {
  return { capabilityId }
}

/** The turns counted under one new demand. */
export function studioInsightDemandTurnFilter(demandCapabilityId: string): FlywheelTurnFilter {
  return { newDemand: true, demandCapabilityId }
}

/** The turns that came to one capability right after another. */
export function studioInsightTransitionTurnFilter({ fromCapabilityId, toCapabilityId }: { fromCapabilityId: string; toCapabilityId: string }): FlywheelTurnFilter {
  return { priorCapabilityId: fromCapabilityId, capabilityId: toCapabilityId }
}

/**
 * @param path - one of the most common paths.
 * @returns the turns of the step worth opening: the first step that lost context, with that condition, else the last step; a step is told by its capability and the one before it, the first step by being a session's first turn.
 */
export function studioInsightPathTurnFilter(path: FlywheelInsightPath): FlywheelTurnFilter {
  const lossIndex = path.nodes.findIndex(node => node.contextLossCount > 0)
  const index = lossIndex >= 0 ? lossIndex : path.nodes.length - 1
  const node = path.nodes[index]
  if (node === undefined) return {}
  const before = path.nodes[index - 1]
  return {
    capabilityId: node.capabilityId,
    ...before === undefined ? { position: 'first' } : { priorCapabilityId: before.capabilityId },
    ...lossIndex >= 0 ? { contextLoss: true } : {},
  }
}

/** The turns of a node of the flow chart: its capability's, narrowed to those that lost context when the node has any. */
export function studioInsightFlowNodeTurnFilter({ capabilityId, contextLossCount }: { capabilityId: string; contextLossCount: number }): FlywheelTurnFilter {
  return { capabilityId, ...contextLossCount > 0 ? { contextLoss: true } : {} }
}
