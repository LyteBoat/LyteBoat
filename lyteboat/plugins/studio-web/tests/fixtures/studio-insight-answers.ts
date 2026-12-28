/**
 * Answers of the flywheel's routes as the typed API client hands them to the
 * 业务洞察 page, for the specs of what the page computes from them.
 */

import type { FlywheelInsightCapability, FlywheelScoreSummary } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelAlignment, StudioFlywheelStatus } from '@lyteboat/contracts/studio-flywheel'

function scoresOf(totalCount: number, scoredCount: number, mean: number | null, lowCount: number): FlywheelScoreSummary {
  return { totalCount, scoredCount, unscoredCount: totalCount - scoredCount, mean, lowCount }
}

/** A capability no turn used, standing where `quadrant` says. */
export function studioInsightCapabilityFixture(capabilityId: string, name: string, overrides: Partial<FlywheelInsightCapability> = {}): FlywheelInsightCapability {
  return {
    capabilityId,
    skill: capabilityId,
    name,
    kind: 'built',
    enabled: true,
    quadrant: 'idle_built',
    bottleneckReasons: [],
    clarificationCount: 0,
    clarificationRate: 0,
    contextLossCount: 0,
    scores: scoresOf(0, 0, null, 0),
    ...overrides,
  }
}

/** One day of an agent with a stable capability, a bottleneck, an unused one, two new demands, three anomalies, and a day before it to compare with. */
export function studioInsightAlignmentFixture(overrides: Partial<StudioFlywheelAlignment> = {}): StudioFlywheelAlignment {
  return {
    agentId: 'helpdesk',
    fromDay: '2026-12-14',
    toDay: '2026-12-14',
    totals: { evaluatedTurns: 40, scoredTurns: 36, mean: 3.9, lowScoreTurns: 5, clarificationTurns: 4, newDemandTurns: 3, contextLossTurns: 1, verificationFailedTurns: 2 },
    capabilities: [
      studioInsightCapabilityFixture('lookup', '查询', { quadrant: 'core_value', scores: scoresOf(20, 20, 4.4, 1) }),
      studioInsightCapabilityFixture('booking', '预约', {
        quadrant: 'bottleneck', bottleneckReasons: ['low_mean', 'low_rate'], clarificationCount: 2, clarificationRate: 0.2, contextLossCount: 1, scores: scoresOf(10, 8, 3.1, 4),
      }),
      studioInsightCapabilityFixture('archive', '归档'),
    ],
    idleBuiltCount: 1,
    bottleneckCount: 1,
    coreValueCount: 1,
    funnel: {
      evaluatedTurns: 40, rejectedTurns: 4, runErrorTurns: 2, acceptedTurns: 34, newDemandTurns: 3, unmatchedTurns: 1, matchedTurns: 30,
      contextLossTurns: 1, clarifyingTurns: 2, lowScoreTurns: 5, deliveredTurns: 22, highQualityTurns: 15, totalTurns: 50, unevaluatedTurns: 10,
    },
    sessionDepth: { totalSessions: 18, singleTurnSessions: 6, multiTurnSessions: 12, multiTurnRate: 12 / 18, singleTurnDropoffRate: 6 / 18 },
    rejections: {
      totalRejected: 4, misdispatchCount: 2, misdispatchSamples: ['帮我写首诗'], normalSwitchCount: 1, normalSwitchSamples: ['顺便订个机票'],
      falseRejectionCount: 1, falseRejectionSamples: ['查一下昨天的记录'], newDemandCount: 1,
    },
    handoffs: { totalCount: 4, channels: [{ key: 'human_agent', turnCount: 3 }, { key: 'other_desk', turnCount: 1 }] },
    anomalies: [{ key: 'tool_error', level: 'P1', count: 3 }, { key: 'boundary_violation', level: 'P0', count: 1 }, { key: 'verification_failed', level: 'P2', count: 2 }],
    transitions: [],
    newDemands: [{ capabilityId: 'cand-1', name: '导出报表', turnCount: 2, sessionCount: 2 }, { capabilityId: 'cand-2', name: '批量修改', turnCount: 1, sessionCount: 1 }],
    previousPeriod: { fromDay: '2026-12-13', toDay: '2026-12-13', evaluatedTurns: 30, mean: 3.6, capabilityCounts: { lookup: 16, booking: 12 }, totalTurns: 40 },
    totalRequests: 50,
    tools: [
      { name: 'search_records', callCount: 30, share: 0.6, errorCount: 3, errorRate: 0.1 },
      { name: 'fetch_record', callCount: 20, share: 0.4, errorCount: 0, errorRate: 0 },
    ],
    ...overrides,
  }
}

/** An agent that is scored, ready, served by a scoring process, and has nothing queued on the day. */
export function studioInsightStatusFixture(overrides: Partial<StudioFlywheelStatus> = {}): StudioFlywheelStatus {
  return { evaluationEnabled: true, ready: true, served: true, monitoringPaused: false, day: '2026-12-14', turnDayCounts: { completed: 40, pending: 0, running: 0, failed: 0 }, usedTokensToday: 0, rateTier: 'adaptive', reviewMaxTurns: 200, openIssues: null, ...overrides }
}
