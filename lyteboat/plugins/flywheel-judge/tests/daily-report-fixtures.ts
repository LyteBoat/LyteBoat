/**
 * What the daily report's tests share: one day's material of a room-booking
 * agent, with three sample turns, as the worker would hand it to the judge.
 */
import type { FlywheelDailyReportMaterial, FlywheelDailyReportSample, FlywheelInsightAlignment, FlywheelScoreSummary } from '@lyteboat/contracts/flywheel'

export const REPORT_DAY = '2026-03-09'

const scores = (totalCount: number, mean: number | null, lowCount = 0): FlywheelScoreSummary => ({ totalCount, scoredCount: mean === null ? 0 : totalCount, unscoredCount: mean === null ? totalCount : 0, mean, lowCount })

/**
 * @param overrides - what differs from a turn that lost context under 会议室预订.
 * @returns one sample turn.
 */
export function reportSample(ref: string, overrides: Partial<FlywheelDailyReportSample> = {}): FlywheelDailyReportSample {
  return {
    agentId: 'helpdesk', sessionId: `session-${ref}`, turn: 2, ref, evaluationId: `evaluation-${ref}`, evaluationRevision: 1,
    questionExcerpt: '还是刚才那间吗', summary: '助手忘了上一轮订的是哪间会议室。', capabilityName: '会议室预订',
    score: 2.1, verdict: 'bad', boundary: 'in_scope', contextLost: true, clarification: false, attributions: ['intent_misinterpretation'],
    ...overrides,
  }
}

/** The statistics of a day with nine judged turns. */
export const REPORT_ALIGNMENT: FlywheelInsightAlignment = {
  agentId: 'helpdesk', fromDay: REPORT_DAY, toDay: REPORT_DAY,
  totals: { evaluatedTurns: 9, scoredTurns: 8, mean: 3.456, lowScoreTurns: 2, clarificationTurns: 3, newDemandTurns: 1, contextLossTurns: 1, verificationFailedTurns: 1 },
  capabilities: [
    { capabilityId: 'cap-room', skill: 'room-booking', name: '会议室预订', kind: 'built', enabled: true, quadrant: 'bottleneck', bottleneckReasons: ['clarification_rate'], clarificationCount: 3, clarificationRate: 0.5, contextLossCount: 1, scores: scores(6, 3.2, 2) },
    { capabilityId: ':general', name: '通用回答', kind: 'built', enabled: true, quadrant: 'core_value', bottleneckReasons: [], clarificationCount: 0, clarificationRate: 0, contextLossCount: 0, scores: scores(2, 4.5) },
    { capabilityId: 'cap-visitor', skill: 'visitor-pass', name: '访客登记', kind: 'built', enabled: true, quadrant: 'idle_built', bottleneckReasons: [], clarificationCount: 0, clarificationRate: 0, contextLossCount: 0, scores: scores(0, null) },
  ],
  idleBuiltCount: 1, bottleneckCount: 1, coreValueCount: 1,
  funnel: { evaluatedTurns: 9, rejectedTurns: 1, runErrorTurns: 0, acceptedTurns: 8, newDemandTurns: 1, unmatchedTurns: 0, matchedTurns: 7, contextLossTurns: 1, clarifyingTurns: 1, lowScoreTurns: 1, deliveredTurns: 4, highQualityTurns: 3 },
  sessionDepth: { totalSessions: 5, singleTurnSessions: 3, multiTurnSessions: 2, multiTurnRate: 0.4, singleTurnDropoffRate: 0.6 },
  rejections: { totalRejected: 1, misdispatchCount: 1, misdispatchSamples: ['帮我订一张机票'], normalSwitchCount: 0, normalSwitchSamples: [], falseRejectionCount: 0, falseRejectionSamples: [], newDemandCount: 0 },
  handoffs: { totalCount: 1, channels: [{ key: 'travel', turnCount: 1 }] },
  anomalies: [{ key: 'verification_failed', level: 'P2', count: 1 }],
  transitions: [{ fromCapabilityId: ':general', fromName: '通用回答', toCapabilityId: 'cap-room', toName: '会议室预订', scores: scores(2, 2.5, 1), targetBaseline: scores(4, 3.55), baselineDelta: -1.05, contextLossCount: 1 }],
  newDemands: [{ capabilityId: 'cand-repair', name: '设备报修', turnCount: 1, sessionCount: 1 }],
  previousPeriod: null,
}

/** A turn no capability took: its sample carries no capability name. */
const { capabilityName: _unused, ...UNMATCHED_SAMPLE } = reportSample('Q3', { questionExcerpt: '打印机坏了 | 找谁修', summary: '没有报修能力，助手只给了前台电话。', score: null, verdict: 'uncertain', contextLost: false, newDemand: '设备报修', attributions: ['capability_unavailable'] })

/**
 * @param overrides - the fields this day differs in.
 * @returns a day with nine judged turns, one still unfinished, and three sample turns.
 */
export function reportMaterial(overrides: Partial<FlywheelDailyReportMaterial> = {}): FlywheelDailyReportMaterial {
  return {
    agentId: 'helpdesk',
    agentName: '行政助手',
    day: REPORT_DAY,
    coverage: { requestCount: 12, evaluatedTurns: 9, scoredTurns: 8, unfinishedTurns: 1 },
    alignment: REPORT_ALIGNMENT,
    samples: [
      reportSample('Q1'),
      reportSample('Q2', { questionExcerpt: '订明天的会议室', summary: '助手追问了时间和人数。', score: 4, verdict: 'fair', contextLost: false, clarification: true, attributions: [] }),
      UNMATCHED_SAMPLE,
    ],
    ...overrides,
  }
}
