/**
 * The five steps of the 总览 funnel: the mean score, the requests, and the
 * turns accepted, matched to a capability, and delivered, each with its share
 * of the requests, its change against the span before, and the turns that did
 * not reach the next step. A loss names the conditions 对话明细 lists its
 * turns by: the funnel's own stage, so the list holds as many turns as the
 * figure says.
 * @module @lyteboat/studio-web/client/studio-insight-funnel-steps
 */

import type { FlywheelTurnFilter } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelAlignment } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_SCORING_MAX_SCORE, studioFlywheelScoreDeltaText, studioScoringTotalText } from './studio-flywheel-scoring.ts'
import { studioInsightChangeRatio, studioInsightChangeText, studioInsightCountText, studioInsightPercentText, studioInsightPreviousText, studioInsightScoreRatio } from './studio-insight-format.ts'

/** One step as the funnel draws it. */
export interface StudioInsightFunnelStep {
  label: string
  /** The step's share of the requests, written. */
  share?: string
  value: string
  /** What follows the value in small type. */
  unit?: string
  /** The change against the span before, written. */
  delta?: string
  /** Whether that change is a fall. */
  deltaDown: boolean
  /** How much of the step's bar is filled, 0 to 1. */
  ratio: number
  /** The turns that stopped at this step, by reason; `filter` lists them in 对话明细, and is absent for turns that were never judged. */
  losses: { label: string; count: number; filter?: FlywheelTurnFilter }[]
}

const STEP_LABELS = ['均分', '总请求', '受理', '命中能力', '有效交付'] as const

/** The steps of a span's statistics; five empty ones until the statistics are read. */
export function studioInsightFunnelSteps(alignment: StudioFlywheelAlignment | null): StudioInsightFunnelStep[] {
  if (alignment === null) return STEP_LABELS.map(label => ({ label, value: '—', deltaDown: false, ratio: 0, losses: [] }))
  const { totals, funnel, previousPeriod: previous, totalRequests } = alignment
  const base = funnel.totalTurns
  const shared = (count: number): Pick<StudioInsightFunnelStep, 'share' | 'value' | 'deltaDown' | 'ratio'> => ({
    share: base > 0 ? studioInsightPercentText(count / base, 1) : '—',
    value: String(count),
    deltaDown: false,
    ratio: base > 0 ? Math.min(1, count / base) : 0,
  })
  const previousText = previous === null ? '' : studioInsightPreviousText(previous)
  const meanDelta = totals.mean !== null && previous !== null && previous.mean !== null ? studioFlywheelScoreDeltaText(totals.mean - previous.mean) : null
  // Without the turn metrics the total holds judged turns only, which is not the number of requests.
  const requests = totalRequests === null ? null : base
  const requestChange = studioInsightChangeRatio(requests, previous?.totalTurns)

  return [
    {
      label: STEP_LABELS[0],
      value: studioScoringTotalText(totals.mean),
      unit: `/ ${String(STUDIO_SCORING_MAX_SCORE)}`,
      ...meanDelta === null ? {} : { delta: `${previousText} ${meanDelta}` },
      deltaDown: meanDelta?.startsWith('−') === true,
      ratio: studioInsightScoreRatio(totals.mean),
      losses: [],
    },
    {
      label: STEP_LABELS[1],
      value: studioInsightCountText(requests),
      ...requestChange === null ? {} : { delta: `${previousText} ${studioInsightChangeText(requestChange)}` },
      deltaDown: requestChange !== null && requestChange < 0,
      ratio: requests !== null && requests > 0 ? 1 : 0,
      losses: [
        { label: '未受理', count: funnel.rejectedTurns, filter: { stage: 'rejected' } },
        ...funnel.runErrorTurns > 0 ? [{ label: '运行报错', count: funnel.runErrorTurns, filter: { stage: 'run_error' } as const }] : [],
        ...funnel.unevaluatedTurns > 0 ? [{ label: '未评分', count: funnel.unevaluatedTurns }] : [],
      ],
    },
    {
      label: STEP_LABELS[2],
      ...shared(funnel.acceptedTurns),
      losses: [
        { label: '新需求', count: funnel.newDemandTurns, filter: { stage: 'new_demand' } },
        ...funnel.unmatchedTurns > 0 ? [{ label: '没有对应能力', count: funnel.unmatchedTurns, filter: { stage: 'unmatched' } as const }] : [],
      ],
    },
    {
      label: STEP_LABELS[3],
      ...shared(funnel.matchedTurns),
      losses: [
        { label: '澄清未完成', count: funnel.clarifyingTurns, filter: { stage: 'clarifying' } },
        { label: '低分', count: funnel.lowScoreTurns, filter: { stage: 'low_score' } },
        { label: '上下文丢失', count: funnel.contextLossTurns, filter: { stage: 'context_loss' } },
      ],
    },
    {
      label: STEP_LABELS[4],
      ...shared(funnel.deliveredTurns),
      losses: [{ label: '高质量', count: funnel.highQualityTurns, filter: { stage: 'delivered', quality: 'high' } }],
    },
  ]
}
