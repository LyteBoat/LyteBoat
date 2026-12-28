import { expect, test } from 'vitest'
import type { FlywheelInsightPath } from '@lyteboat/contracts/flywheel'
import { studioInsightReportCitationOf } from '../src/client/studio-insight-report-citation.ts'
import {
  STUDIO_INSIGHT_REJECTION_TURN_FILTERS, studioInsightCapabilityTurnFilter, studioInsightDemandTurnFilter, studioInsightFlowNodeTurnFilter, studioInsightPathTurnFilter, studioInsightTransitionTurnFilter,
} from '../src/client/studio-insight-turn-links.ts'

function pathOf(...nodes: [capabilityId: string, contextLossCount: number][]): FlywheelInsightPath {
  return {
    pathKey: nodes.map(([capabilityId]) => capabilityId).join('>'),
    label: nodes.map(([capabilityId]) => capabilityId).join(' → '),
    sessionCount: 3,
    nodes: nodes.map(([capabilityId, contextLossCount], index) => ({ step: index + 1, capabilityId, name: capabilityId, scoredCount: 3, mean: 4, contextLossCount })),
  }
}

test('a capability\'s 明细 lists the turns whose capability it is', () => {
  expect(studioInsightCapabilityTurnFilter('booking')).toEqual({ capabilityId: 'booking' })
})

test('误分配 lists the requests turned away on a first turn that were not wrongly turned away', () => {
  expect(STUDIO_INSIGHT_REJECTION_TURN_FILTERS.misdispatch).toEqual({ outcome: 'rejected', position: 'first', notAnomaly: 'false_rejection' })
})

test('中途超范围 lists the requests turned away on a later turn that were not wrongly turned away', () => {
  expect(STUDIO_INSIGHT_REJECTION_TURN_FILTERS.normalSwitch).toEqual({ outcome: 'rejected', position: 'followup', notAnomaly: 'false_rejection' })
})

test('误拦 lists the requests wrongly turned away', () => {
  expect(STUDIO_INSIGHT_REJECTION_TURN_FILTERS.falseRejection).toEqual({ outcome: 'rejected', anomaly: 'false_rejection' })
})

test('a new demand\'s 明细 lists the turns counted under it', () => {
  expect(studioInsightDemandTurnFilter('cand-1')).toEqual({ newDemand: true, demandCapabilityId: 'cand-1' })
})

test('a switch\'s 明细 lists the turns that came to the one capability right after the other', () => {
  expect(studioInsightTransitionTurnFilter({ fromCapabilityId: 'lookup', toCapabilityId: 'booking' })).toEqual({ priorCapabilityId: 'lookup', capabilityId: 'booking' })
})

test('a path\'s 明细 lists its last step when no step lost context', () => {
  expect(studioInsightPathTurnFilter(pathOf(['lookup', 0], ['booking', 0], ['archive', 0]))).toEqual({ capabilityId: 'archive', priorCapabilityId: 'booking' })
  expect(studioInsightPathTurnFilter(pathOf(['lookup', 0]))).toEqual({ capabilityId: 'lookup', position: 'first' })
})

test('a path\'s 明细 lists the first step that lost context, with that condition', () => {
  expect(studioInsightPathTurnFilter(pathOf(['lookup', 0], ['booking', 2], ['archive', 1]))).toEqual({ capabilityId: 'booking', priorCapabilityId: 'lookup', contextLoss: true })
  expect(studioInsightPathTurnFilter(pathOf(['lookup', 1], ['booking', 0]))).toEqual({ capabilityId: 'lookup', position: 'first', contextLoss: true })
})

test('a path without a step lists every turn', () => {
  expect(studioInsightPathTurnFilter(pathOf())).toEqual({})
})

test('a node of the flow lists its capability\'s turns, those that lost context when it has any', () => {
  expect(studioInsightFlowNodeTurnFilter({ capabilityId: 'booking', contextLossCount: 0 })).toEqual({ capabilityId: 'booking' })
  expect(studioInsightFlowNodeTurnFilter({ capabilityId: 'booking', contextLossCount: 2 })).toEqual({ capabilityId: 'booking', contextLoss: true })
})

test('a report\'s quote mark cites the turn of the reference it names', () => {
  const references = [{ ref: 'Q1', sessionId: 's1', turn: 2 }, { ref: 'Q12', sessionId: 's9', turn: 5 }]

  expect(studioInsightReportCitationOf('[Q12]', references)).toEqual({ sessionId: 's9', turn: 5 })
  expect(studioInsightReportCitationOf(' [Q1] ', references)).toEqual({ sessionId: 's1', turn: 2 })
})

test('a text that is no quote mark of the report cites nothing', () => {
  const references = [{ ref: 'Q1', sessionId: 's1', turn: 2 }]

  expect(studioInsightReportCitationOf('[Q2]', references)).toBeNull()
  expect(studioInsightReportCitationOf('Q1', references)).toBeNull()
  expect(studioInsightReportCitationOf('', references)).toBeNull()
  expect(studioInsightReportCitationOf(null, references)).toBeNull()
})
