/**
 * The rows of 总览's 待关注 table, most urgent first: the span's anomalies by
 * level, the issues nobody has decided about, its bottleneck capabilities
 * from the lowest mean, its new demands, and the enabled capabilities no turn
 * used. A row names what its 「明细」 opens: the turns it counts, by the
 * conditions of 对话明细, or the undecided issues.
 * @module @lyteboat/studio-web/client/studio-insight-watch-rows
 */

import type { FlywheelInsightAnomaly, FlywheelTurnFilter } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelAlignment } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_INSIGHT_ANOMALY_LABELS, studioInsightBottleneckText } from './studio-insight-format.ts'

/** What a row's 「明细」 opens: 对话明细 with these conditions, or the 问题 tab with the undecided issues. */
export type StudioInsightWatchTarget = { kind: 'turns'; filter: FlywheelTurnFilter } | { kind: 'issues' }

/** One row: what kind of thing it is, what it is about, and its figure. */
interface StudioInsightWatchRow {
  key: string
  badge: string
  tone: '' | 'warn' | 'err'
  subject: string
  /** Names set after the subject in the code face: the tools that failed. */
  detail?: string
  figure: string
  /** Absent for a row that counts no turn: the capabilities nobody used. */
  target?: StudioInsightWatchTarget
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
      target: { kind: 'turns', filter: { anomaly: anomaly.key } },
    }))
}

/**
 * @param alignment - a span's statistics.
 * @param openIssues - the agent's issues nobody has confirmed or rejected, whatever the day; null for a user who may not see issues.
 * @returns the rows; empty when nothing needs attention.
 */
export function studioInsightWatchRows(alignment: StudioFlywheelAlignment, openIssues: number | null = null): StudioInsightWatchRow[] {
  const { capabilities, newDemands, totals } = alignment
  const bottlenecks = capabilities
    .filter(capability => capability.quadrant === 'bottleneck')
    .toSorted((a, b) => (a.scores.mean ?? Infinity) - (b.scores.mean ?? Infinity))
  const unused = capabilities.filter(capability => capability.enabled && capability.scores.totalCount === 0)
  return [
    ...studioInsightAnomalyRows(alignment),
    ...openIssues !== null && openIssues > 0
      ? [{ key: 'issues', badge: '问题', tone: 'warn' as const, subject: '待确认的问题（全部日期）', figure: `${String(openIssues)} 条`, target: { kind: 'issues' as const } }]
      : [],
    ...bottlenecks.map((capability): StudioInsightWatchRow => ({
      key: `bottleneck-${capability.capabilityId}`,
      badge: '瓶颈',
      tone: 'warn',
      subject: capability.name,
      figure: studioInsightBottleneckText(capability),
      target: { kind: 'turns', filter: { capabilityId: capability.capabilityId } },
    })),
    ...newDemands.length > 0
      ? [{
          key: 'new-demand',
          badge: '新需求',
          tone: '' as const,
          subject: newDemands.map(demand => demand.name).join('、'),
          figure: `${String(newDemands.reduce((sum, demand) => sum + demand.turnCount, 0))} 轮`,
          target: { kind: 'turns' as const, filter: { newDemand: true as const } },
        }]
      : [],
    ...unused.length > 0 && totals.evaluatedTurns > 0
      ? [{ key: 'idle', badge: '未使用', tone: '' as const, subject: unused.map(capability => capability.name).join('、'), figure: '0 命中' }]
      : [],
  ]
}
