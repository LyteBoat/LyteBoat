/**
 * The 业务洞察 page's 总览: the funnel of the span's requests and scores, what
 * needs attention, and the trend of the last days.
 * @module @lyteboat/studio-web/client/studio-insight-overview-tab
 */

import { useCallback } from 'react'
import { studioApi } from './studio-api-client.ts'
import { studioFlywheelIssuesPath, studioFlywheelTurnsPath } from './studio-flywheel-workspace.ts'
import { StudioInsightDetailLink } from './studio-insight-detail-link.tsx'
import { StudioInsightFunnel } from './studio-insight-funnel.tsx'
import { StudioInsightLoadError, StudioInsightSectionHead } from './studio-insight-primitives.tsx'
import { useStudioInsightReading } from './studio-insight-reading.ts'
import { StudioInsightTrendChart } from './studio-insight-trend-chart.tsx'
import { studioInsightWatchRows, type StudioInsightWatchTarget } from './studio-insight-watch-rows.ts'
import type { StudioInsightWorkspace } from './studio-insight-workspace.ts'

function StudioInsightWatchTable({ workspace }: { workspace: StudioInsightWorkspace }) {
  const { agentId, range } = workspace
  const rows = workspace.alignment === null ? [] : studioInsightWatchRows(workspace.alignment, workspace.openIssues)
  const hrefOf = (target: StudioInsightWatchTarget) => target.kind === 'issues' ? studioFlywheelIssuesPath(agentId, 'open', range) : studioFlywheelTurnsPath(agentId, range, target.filter)
  return (
    <section>
      <StudioInsightSectionHead count={rows.length > 0 ? rows.length : undefined} title="待关注" />
      {workspace.alignment !== null && rows.length === 0 && <div className="flywheel-empty">没有待关注的事</div>}
      {rows.length > 0 && (
        <table className="flywheel-table">
          <thead>
            <tr>
              <th style={{ width: 72 }}>级别</th>
              <th>事项</th>
              <th className="num">数字</th>
              <th aria-label="操作" style={{ width: 40 }} />
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.key}>
                <td><span className={`badge ${row.tone} flywheel-badge-plain`}>{row.badge}</span></td>
                <td>{row.subject}{row.detail !== undefined && <> · <span className="flywheel-mono flywheel-small">{row.detail}</span></>}</td>
                <td className="num">{row.figure}</td>
                <td className="act">{row.target !== undefined && <StudioInsightDetailLink to={hrefOf(row.target)} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

function StudioInsightTrendSection({ workspace }: { workspace: StudioInsightWorkspace }) {
  const { agentId, range: { toDay }, selectRange } = workspace
  const trends = useStudioInsightReading(useCallback(() => studioApi.flywheelTrends(agentId, toDay), [agentId, toDay]), workspace.refreshKey)
  return (
    <section>
      <StudioInsightSectionHead title="近 14 天">
        <span className="flywheel-legend"><i />请求量<i className="accent" />均分</span>
      </StudioInsightSectionHead>
      {trends.error !== null && <StudioInsightLoadError error={trends.error} onRetry={() => void trends.reload()} />}
      <StudioInsightTrendChart lastDay={toDay} onSelectDay={day => selectRange({ fromDay: day, toDay: day })} points={trends.answer?.points ?? []} selectedDay={toDay} />
    </section>
  )
}

/** The tab's body. */
export function StudioInsightOverviewTab({ workspace }: { workspace: StudioInsightWorkspace }) {
  return (
    <>
      <section className="flywheel-section">
        <StudioInsightFunnel alignment={workspace.alignment} turnsHref={filter => studioFlywheelTurnsPath(workspace.agentId, workspace.range, filter)} />
      </section>
      <div className="flywheel-cols flywheel-cols-main">
        <StudioInsightWatchTable workspace={workspace} />
        <StudioInsightTrendSection workspace={workspace} />
      </div>
    </>
  )
}
