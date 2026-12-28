/**
 * The 业务洞察 page's 用户心智: how deep sessions go, the flow of the most
 * common paths between capabilities, the switches from one capability to
 * another with what they cost, the paths themselves, and what sessions start
 * and end with. A node of the flow, a switch and a path each link to their
 * turns in 对话明细.
 * @module @lyteboat/studio-web/client/studio-insight-mind-tab
 */

import { useCallback, useMemo, useState, type CSSProperties } from 'react'
import type { FlywheelInsightPath, FlywheelInsightTransition, FlywheelTurnFilter } from '@lyteboat/contracts/flywheel'
import { studioApi } from './studio-api-client.ts'
import { hasStudioFlywheelScoreDropped, studioFlywheelScoreDeltaText, studioScoringTotalText } from './studio-flywheel-scoring.ts'
import { studioFlywheelTurnsPath } from './studio-flywheel-workspace.ts'
import { StudioInsightDetailLink } from './studio-insight-detail-link.tsx'
import { isStudioInsightStepScoreLow, studioInsightPercentText } from './studio-insight-format.ts'
import { studioInsightFlowLayout } from './studio-insight-path-flow-layout.ts'
import { StudioInsightPathFlow } from './studio-insight-path-flow.tsx'
import { StudioInsightBar, StudioInsightLoadError, StudioInsightMetric, StudioInsightSectionHead, StudioInsightSegmented } from './studio-insight-primitives.tsx'
import { useStudioInsightReading } from './studio-insight-reading.ts'
import { studioInsightEntryRows, studioInsightExitRows, type StudioInsightSessionRow } from './studio-insight-session-rows.ts'
import { studioInsightFlowNodeTurnFilter, studioInsightPathTurnFilter, studioInsightTransitionTurnFilter } from './studio-insight-turn-links.ts'
import type { StudioInsightWorkspace } from './studio-insight-workspace.ts'

/** Up to this many steps, the switches' table still fits beside the flow chart; past it the two stack. */
const FLOW_SIDE_BY_SIDE_STEPS = 3

type StudioInsightLossFilter = 'all' | 'loss'
type StudioInsightFlowStyle = CSSProperties & { '--flow-width': string }
/** The path of 对话明细 with the page's days and these conditions. */
type StudioInsightTurnsHref = (filter: FlywheelTurnFilter) => string

function StudioInsightLossFilterControl({ label, total, lossCount, value, onChange }: { label: string; total: number; lossCount: number; value: StudioInsightLossFilter; onChange(filter: StudioInsightLossFilter): void }) {
  return (
    <StudioInsightSegmented<StudioInsightLossFilter>
      label={label}
      onChange={onChange}
      options={[{ id: 'all', label: `全部 ${String(total)}` }, { id: 'loss', label: `有丢失 ${String(lossCount)}` }]}
      value={value}
    />
  )
}

function StudioInsightTransitionTable({ transitions, turnsHref }: { transitions: readonly FlywheelInsightTransition[]; turnsHref: StudioInsightTurnsHref }) {
  const [filter, setFilter] = useState<StudioInsightLossFilter>('all')
  const withLoss = transitions.filter(transition => transition.contextLossCount > 0)
  const rows = (filter === 'all' ? transitions : withLoss).toSorted((a, b) => (a.baselineDelta ?? Infinity) - (b.baselineDelta ?? Infinity))
  return (
    <section>
      <StudioInsightSectionHead title="能力切换">
        <StudioInsightLossFilterControl label="切换筛选" lossCount={withLoss.length} onChange={setFilter} total={transitions.length} value={filter} />
      </StudioInsightSectionHead>
      {rows.length === 0 && <div className="flywheel-empty">当日没有跨能力切换</div>}
      {rows.length > 0 && (
        <table className="flywheel-table">
          <thead>
            <tr><th>切换</th><th className="num">切换后得分</th><th className="num">首问得分</th><th className="num">差值</th><th aria-label="操作" /></tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const delta = row.baselineDelta
              const worse = hasStudioFlywheelScoreDropped(delta)
              return (
                <tr className="two" key={`${row.fromCapabilityId}->${row.toCapabilityId}`}>
                  <td>
                    <span className="flywheel-cell-name">{row.fromName} → {row.toName}</span>
                    <span className="flywheel-cell-id">{row.scores.totalCount} 次{row.contextLossCount > 0 && ` · 丢失 ${String(row.contextLossCount)} 次`}</span>
                  </td>
                  <td className={`num ${worse ? 'flywheel-err-text' : ''}`}>{studioScoringTotalText(row.scores.mean)}</td>
                  <td className={`num ${row.targetBaseline.mean === null ? 'flywheel-sub' : ''}`}>{studioScoringTotalText(row.targetBaseline.mean)}</td>
                  <td className={`num ${worse ? 'flywheel-err-text' : delta === null ? 'flywheel-sub' : ''}`}>{delta === null ? '—' : studioFlywheelScoreDeltaText(delta)}</td>
                  <td className="act"><StudioInsightDetailLink to={turnsHref(studioInsightTransitionTurnFilter(row))} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}

function StudioInsightPathChain({ path }: { path: FlywheelInsightPath }) {
  return (
    <>
      {path.nodes.map((node, index) => (
        <span key={node.step}>
          {index > 0 && <span className={`flywheel-step-arrow ${node.contextLossCount > 0 ? 'err' : ''}`}>→</span>}
          <span className="flywheel-step-chip">
            {node.name}
            <b className={isStudioInsightStepScoreLow(node.mean) || node.contextLossCount > 0 ? 'err' : undefined}>{studioScoringTotalText(node.mean)}</b>
            {node.contextLossCount > 0 && <em>丢失 {node.contextLossCount}</em>}
          </span>
        </span>
      ))}
    </>
  )
}

function StudioInsightPathTable({ paths, totalSessions, turnsHref }: { paths: readonly FlywheelInsightPath[]; totalSessions: number; turnsHref: StudioInsightTurnsHref }) {
  const [filter, setFilter] = useState<StudioInsightLossFilter>('all')
  const withLoss = paths.filter(path => path.nodes.some(node => node.contextLossCount > 0))
  const rows = filter === 'all' ? paths : withLoss
  const maxSessions = Math.max(1, ...paths.map(path => path.sessionCount))
  return (
    <section className="flywheel-section">
      <StudioInsightSectionHead count={`会话最多的 ${String(paths.length)} 条`} title="高频路径">
        <StudioInsightLossFilterControl label="路径筛选" lossCount={withLoss.length} onChange={setFilter} total={paths.length} value={filter} />
      </StudioInsightSectionHead>
      {rows.length === 0 && <div className="flywheel-empty">当日没有路径记录</div>}
      {rows.length > 0 && (
        <table className="flywheel-table">
          <tbody>
            {rows.map((path, index) => (
              <tr key={path.pathKey}>
                <td className="flywheel-mono flywheel-sub" style={{ width: 32 }}>#{index + 1}</td>
                <td><StudioInsightPathChain path={path} /></td>
                <td style={{ width: 160 }}><StudioInsightBar ratio={path.sessionCount / maxSessions} /></td>
                <td className="num" style={{ width: 112 }}>
                  {path.sessionCount} 会话 · {totalSessions > 0 ? studioInsightPercentText(path.sessionCount / totalSessions) : '—'}
                </td>
                <td className="act" style={{ width: 40 }}><StudioInsightDetailLink to={turnsHref(studioInsightPathTurnFilter(path))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

function StudioInsightDistribution({ title, totalSessions, rows }: { title: string; totalSessions: number; rows: readonly StudioInsightSessionRow[] }) {
  const largest = Math.max(1, ...rows.map(row => row.count))
  return (
    <section>
      <StudioInsightSectionHead count={`${String(totalSessions)} 会话`} title={title} />
      {rows.length === 0 && <div className="flywheel-empty">当日没有会话</div>}
      {rows.map(row => (
        <div className="flywheel-rank wide" key={row.key}>
          <span className="flywheel-rank-name" title={row.label}>{row.label}</span>
          <StudioInsightBar ratio={row.count / largest} />
          <span className="flywheel-rank-value">{row.count} · {studioInsightPercentText(row.share)}</span>
        </div>
      ))}
    </section>
  )
}

function studioInsightFlowColumnsClass(steps: number): string {
  if (steps === 0) return 'flywheel-cols-half'
  return steps <= FLOW_SIDE_BY_SIDE_STEPS ? 'flywheel-cols-flow' : ''
}

/** The tab's body. */
export function StudioInsightMindTab({ workspace }: { workspace: StudioInsightWorkspace }) {
  const { agentId, alignment, range, range: { fromDay, toDay } } = workspace
  const turnsHref: StudioInsightTurnsHref = filter => studioFlywheelTurnsPath(agentId, range, filter)
  const reading = useStudioInsightReading(useCallback(() => studioApi.flywheelPaths(agentId, { fromDay, toDay }), [agentId, fromDay, toDay]), workspace.refreshKey)
  const paths = reading.answer
  const transitions = useMemo(() => paths?.transitions ?? alignment?.transitions ?? [], [paths, alignment])
  const layout = useMemo(() => studioInsightFlowLayout(paths?.paths ?? [], transitions), [paths, transitions])
  const switchLossCount = transitions.reduce((sum, transition) => sum + transition.contextLossCount, 0)
  const depth = paths?.sessionDepth ?? alignment?.sessionDepth ?? null
  const totalSessions = depth?.totalSessions ?? 0
  const flowStyle: StudioInsightFlowStyle = { '--flow-width': `${String(layout.width)}px` }

  return (
    <>
      {reading.error !== null && <StudioInsightLoadError error={reading.error} onRetry={() => void reading.reload()} />}
      <div className="flywheel-metrics" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
        <StudioInsightMetric label="已评会话" value={depth === null ? '—' : depth.totalSessions} />
        <StudioInsightMetric label="多轮占比" note={depth === null ? undefined : `${String(depth.multiTurnSessions)} 会话`} value={depth === null ? '—' : studioInsightPercentText(depth.multiTurnRate)} />
        <StudioInsightMetric label="单轮会话" note={depth === null ? undefined : `${String(depth.singleTurnSessions)} 会话`} value={depth === null ? '—' : studioInsightPercentText(depth.singleTurnDropoffRate)} />
        <StudioInsightMetric
          label="上下文丢失"
          note={alignment === null ? undefined : `轮 · 切换能力时 ${String(switchLossCount)}`}
          value={alignment === null ? '—' : alignment.totals.contextLossTurns}
        />
      </div>
      <div className={`flywheel-cols ${studioInsightFlowColumnsClass(layout.steps)}`} style={flowStyle}>
        <section>
          <StudioInsightSectionHead count={paths === null ? undefined : `会话最多的 ${String(paths.paths.length)} 条路径`} title="多轮流向">
            <span className="flywheel-legend"><i />线宽 = 会话数<i className="err" />上下文丢失<i className="accent" />切换后提分</span>
          </StudioInsightSectionHead>
          {paths !== null && layout.steps === 0 && <div className="flywheel-empty">当日没有多轮流向</div>}
          {layout.steps > 0 && <div style={{ paddingTop: 16 }}><StudioInsightPathFlow layout={layout} nodeHref={node => turnsHref(studioInsightFlowNodeTurnFilter(node))} /></div>}
        </section>
        <StudioInsightTransitionTable transitions={transitions} turnsHref={turnsHref} />
      </div>
      {paths !== null && (
        <>
          <StudioInsightPathTable paths={paths.paths} totalSessions={totalSessions} turnsHref={turnsHref} />
          <div className="flywheel-cols flywheel-cols-half">
            <StudioInsightDistribution rows={studioInsightEntryRows(paths.entryDistribution)} title="首轮能力" totalSessions={totalSessions} />
            <StudioInsightDistribution rows={studioInsightExitRows(paths.exitDistribution)} title="结束方式" totalSessions={totalSessions} />
          </div>
        </>
      )}
    </>
  )
}
