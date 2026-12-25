/**
 * The 业务洞察 page's 能力雷达: the capabilities with where each stands, the
 * turned-away requests by kind, the new demands (an editor merges one into
 * another), and where requests were handed off.
 * @module @lyteboat/studio-web/client/studio-insight-radar-tab
 */

import { useState } from 'react'
import type { FlywheelInsightCapability } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelAlignment } from '@lyteboat/contracts/studio-flywheel'
import { isStudioFlywheelScoreLow, studioScoringTotalText } from './studio-flywheel-scoring.ts'
import { StudioInsightDemandMergeDialog } from './studio-insight-demand-merge-dialog.tsx'
import {
  STUDIO_INSIGHT_QUADRANT_LABELS, studioInsightBottleneckText, studioInsightChangeRatio, studioInsightChangeText, studioInsightPercentText, studioInsightPreviousText,
} from './studio-insight-format.ts'
import { studioInsightHandoffRows } from './studio-insight-handoff-rows.ts'
import { StudioInsightBar, StudioInsightSectionHead, StudioInsightSegmented } from './studio-insight-primitives.tsx'
import type { StudioInsightWorkspace } from './studio-insight-workspace.ts'

type StudioInsightCapabilityFilter = 'all' | 'bottleneck' | 'idle'

function studioInsightChangeClass(idle: boolean, change: number | null): string {
  if (!idle && change !== null && change < 0) return 'flywheel-err-text'
  return change === null || change === 0 ? 'flywheel-sub' : ''
}

/** @param previousCounts - the span before's turns by capability; null when there is no span to compare with, and the column is left out. */
function StudioInsightCapabilityRow({ capability, previousCounts }: { capability: FlywheelInsightCapability; previousCounts: { [capabilityId: string]: number } | null }) {
  const { scores } = capability
  const hits = scores.totalCount
  const idle = hits === 0
  const change = studioInsightChangeRatio(hits, previousCounts?.[capability.capabilityId])
  const lowRate = scores.scoredCount > 0 ? scores.lowCount / scores.scoredCount : null
  const bottleneck = capability.quadrant === 'bottleneck'
  return (
    <tr className={`two ${idle ? 'dim' : ''}`}>
      <td>
        <span className="flywheel-cell-name">{capability.name}</span>
        {capability.skill !== undefined && <span className="flywheel-cell-id">{capability.skill}</span>}
      </td>
      <td>
        <span className={`badge ${bottleneck ? 'warn' : ''}`}>{STUDIO_INSIGHT_QUADRANT_LABELS[capability.quadrant]}</span>
        {bottleneck && <span className="flywheel-sub flywheel-small" style={{ marginLeft: 8 }}>{studioInsightBottleneckText(capability)}</span>}
      </td>
      <td className="num">{hits}</td>
      {previousCounts !== null && <td className={`num ${studioInsightChangeClass(idle, change)}`}>{studioInsightChangeText(change)}</td>}
      <td className={`num ${isStudioFlywheelScoreLow(scores.mean) ? 'flywheel-err-text' : ''}`}>{idle ? '—' : studioScoringTotalText(scores.mean)}</td>
      <td className={`num ${lowRate !== null && lowRate > 0 ? 'flywheel-err-text' : ''}`}>{idle ? '—' : studioInsightPercentText(lowRate)}</td>
      <td className="num">{idle ? '—' : studioInsightPercentText(capability.clarificationRate)}</td>
      <td className="num">{idle ? '—' : capability.contextLossCount}</td>
    </tr>
  )
}

function StudioInsightCapabilitySection({ alignment }: { alignment: StudioFlywheelAlignment | null }) {
  const [filter, setFilter] = useState<StudioInsightCapabilityFilter>('all')
  const capabilities = alignment?.capabilities ?? []
  const previous = alignment?.previousPeriod ?? null
  const isIdle = (capability: FlywheelInsightCapability): boolean => capability.scores.totalCount === 0
  const isBottleneck = (capability: FlywheelInsightCapability): boolean => capability.quadrant === 'bottleneck'
  const shown = filter === 'all' ? capabilities : capabilities.filter(filter === 'bottleneck' ? isBottleneck : isIdle)
  return (
    <section className="flywheel-section">
      <StudioInsightSectionHead count={alignment === null ? '—' : capabilities.length} title="已有能力">
        <StudioInsightSegmented<StudioInsightCapabilityFilter>
          label="能力筛选"
          onChange={setFilter}
          options={[
            { id: 'all', label: '全部' },
            { id: 'bottleneck', label: `瓶颈 ${String(capabilities.filter(isBottleneck).length)}` },
            { id: 'idle', label: `未使用 ${String(capabilities.filter(isIdle).length)}` },
          ]}
          value={filter}
        />
      </StudioInsightSectionHead>
      <table className="flywheel-table">
        <thead>
          <tr>
            <th>能力</th>
            <th>状态</th>
            <th className="num">命中</th>
            {previous !== null && <th className="num">{studioInsightPreviousText(previous)}</th>}
            <th className="num">均分</th>
            <th className="num">低分率</th>
            <th className="num">澄清率</th>
            <th className="num">上下文丢失</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(capability => <StudioInsightCapabilityRow capability={capability} key={capability.capabilityId} previousCounts={previous?.capabilityCounts ?? null} />)}
        </tbody>
      </table>
    </section>
  )
}

function StudioInsightRejectionColumn({ label, count, sample, alarming = false }: { label: string; count: number; sample: string | undefined; alarming?: boolean }) {
  return (
    <div className="flywheel-col">
      <div className="flywheel-col-k">{label}</div>
      <div className={`flywheel-col-v ${alarming && count > 0 ? 'flywheel-err-text' : ''}`}>{count}</div>
      {count === 0
        ? <div className="flywheel-col-empty">当日没有这类样本</div>
        : <div className="flywheel-mini flywheel-mini-two"><span title={sample}>{sample === undefined || sample === '' ? `${String(count)} 轮` : sample}</span></div>}
    </div>
  )
}

function StudioInsightRejectionSection({ alignment }: { alignment: StudioFlywheelAlignment | null }) {
  const rejections = alignment?.rejections
  return (
    <section className="flywheel-section">
      <StudioInsightSectionHead count={rejections === undefined ? '—' : rejections.misdispatchCount + rejections.normalSwitchCount + rejections.falseRejectionCount} title="未受理" />
      {rejections !== undefined && (
        <div className="flywheel-cols flywheel-cols-three" style={{ marginTop: 0 }}>
          <StudioInsightRejectionColumn count={rejections.misdispatchCount} label="误分配" sample={rejections.misdispatchSamples[0]} />
          <StudioInsightRejectionColumn count={rejections.normalSwitchCount} label="中途超范围" sample={rejections.normalSwitchSamples[0]} />
          <StudioInsightRejectionColumn alarming count={rejections.falseRejectionCount} label="误拦" sample={rejections.falseRejectionSamples[0]} />
        </div>
      )}
    </section>
  )
}

function StudioInsightDemandSection({ workspace }: { workspace: StudioInsightWorkspace }) {
  const [merging, setMerging] = useState(false)
  const { alignment } = workspace
  const demands = alignment?.newDemands ?? []

  function showMerged(): void {
    setMerging(false)
    workspace.reload()
  }

  return (
    <section className="flywheel-section">
      <StudioInsightSectionHead count={alignment === null ? '—' : demands.length} title="新需求">
        {workspace.editable && demands.length > 0 && <button className="btn" onClick={() => setMerging(true)} type="button">合并</button>}
      </StudioInsightSectionHead>
      {alignment !== null && demands.length === 0 && <div className="flywheel-empty">当日没有新需求</div>}
      {demands.length > 0 && (
        <table className="flywheel-table">
          <thead>
            <tr>
              <th>需求</th>
              <th className="num" style={{ width: 96 }}>轮数</th>
              <th className="num" style={{ width: 96 }}>会话数</th>
            </tr>
          </thead>
          <tbody>
            {demands.map(demand => (
              <tr key={demand.capabilityId}>
                <td>{demand.name}</td>
                <td className="num">{demand.turnCount}</td>
                <td className="num">{demand.sessionCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {merging && <StudioInsightDemandMergeDialog onClose={() => setMerging(false)} onMerged={showMerged} workspace={workspace} />}
    </section>
  )
}

function StudioInsightHandoffSection({ alignment }: { alignment: StudioFlywheelAlignment | null }) {
  const rows = alignment === null ? [] : studioInsightHandoffRows(alignment.handoffs)
  return (
    <section className="flywheel-section">
      <StudioInsightSectionHead count={alignment === null ? '—' : alignment.handoffs.totalCount} title="转出" />
      {alignment !== null && rows.length === 0 && <div className="flywheel-empty">当日没有转出</div>}
      {rows.length > 0 && (
        <table className="flywheel-table">
          <thead>
            <tr>
              <th>去向</th>
              <th className="num">轮数</th>
              <th aria-label="占比" style={{ width: 192 }} />
              <th className="num">拦截</th>
              <th className="num">建议</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr className={row.turnCount === 0 ? 'dim' : undefined} key={row.key}>
                <td>拦截 · <span className="flywheel-mono flywheel-sub flywheel-small">{row.key}</span></td>
                <td className="num">{row.turnCount}</td>
                <td>{row.turnCount > 0 && <StudioInsightBar fixed ratio={row.ratio} />}</td>
                <td className="num">{row.interceptedCount}</td>
                <td className="num">{row.suggestedCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

/** The tab's body. */
export function StudioInsightRadarTab({ workspace }: { workspace: StudioInsightWorkspace }) {
  return (
    <>
      <StudioInsightCapabilitySection alignment={workspace.alignment} />
      <StudioInsightRejectionSection alignment={workspace.alignment} />
      <StudioInsightDemandSection workspace={workspace} />
      <StudioInsightHandoffSection alignment={workspace.alignment} />
    </>
  )
}
