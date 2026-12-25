/**
 * The rows of 总览's 待关注 table, most urgent first: the span's anomalies by
 * level, its bottleneck capabilities from the lowest mean, its new demands,
 * and the enabled capabilities no turn used.
 * @module @lyteboat/studio-web/client/studio-insight-watch-rows
 */

import type { FlywheelInsightAnomaly } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelAlignment } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_INSIGHT_ANOMALY_LABELS, studioInsightBottleneckText } from './studio-insight-format.ts'

/** One row: what kind of thing it is, what it is about, and its figure. */
interface StudioInsightWatchRow {
  key: string
  badge: string
  tone: '' | 'warn' | 'err'
  subject: string
  /** Names set after the subject in the code face: the tools that failed. */
  detail?: string
  figure: string
}

const ANOMALY_LEVEL_ORDER: Readonly<Record<FlywheelInsightAnomaly['level'], number>> = { P0: 0, P1: 1, P2: 2 }
const ANOMALY_LEVEL_TONES: Readonly<Record<FlywheelInsightAnomaly['level'], StudioInsightWatchRow['tone']>> = { P0: 'err', P1: 'warn', P2: '' }

function studioInsightAnomalyRows({ anomalies, tools }: StudioFlywheelAlignment): StudioInsightWatchRow[] {
  const failedTools = tools.filter(tool => tool.errorCount > 0).map(tool => tool.name)
  return anomalies
    .filter(anomaly => anomaly.count > 0)
    .toSorted((a, b) => ANOMALY_LEVEL_ORDER[a.level] - ANOMALY_LEVEL_ORDER[b.level])
    .map(anomaly => ({
      key: `anomaly-${anomaly.key}`,
      badge: anomaly.level,
      tone: ANOMALY_LEVEL_TONES[anomaly.level],
      subject: STUDIO_INSIGHT_ANOMALY_LABELS[anomaly.key],
      ...anomaly.key === 'tool_error' && failedTools.length > 0 ? { detail: failedTools.join('、') } : {},
      figure: `${String(anomaly.count)} 起`,
    }))
}

/** The rows of a span's statistics; empty when nothing needs attention. */
export function studioInsightWatchRows(alignment: StudioFlywheelAlignment): StudioInsightWatchRow[] {
  const { capabilities, newDemands, totals } = alignment
  const bottlenecks = capabilities
    .filter(capability => capability.quadrant === 'bottleneck')
    .toSorted((a, b) => (a.scores.mean ?? Infinity) - (b.scores.mean ?? Infinity))
  const unused = capabilities.filter(capability => capability.enabled && capability.scores.totalCount === 0)
  return [
    ...studioInsightAnomalyRows(alignment),
    ...bottlenecks.map((capability): StudioInsightWatchRow => ({
      key: `bottleneck-${capability.capabilityId}`,
      badge: '瓶颈',
      tone: 'warn',
      subject: capability.name,
      figure: studioInsightBottleneckText(capability),
    })),
    ...newDemands.length > 0
      ? [{
          key: 'new-demand',
          badge: '新需求',
          tone: '' as const,
          subject: newDemands.map(demand => demand.name).join('、'),
          figure: `${String(newDemands.reduce((sum, demand) => sum + demand.turnCount, 0))} 轮`,
        }]
      : [],
    ...unused.length > 0 && totals.evaluatedTurns > 0
      ? [{ key: 'idle', badge: '未使用', tone: '' as const, subject: unused.map(capability => capability.name).join('、'), figure: '0 命中' }]
      : [],
  ]
}
