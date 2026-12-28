/**
 * The 业务洞察 page's head, one row: the tabs on the left; on the right the
 * agent's scoring state, the days, and the refresh. The days and the refresh
 * show once the scoring state and the days are known.
 * @module @lyteboat/studio-web/client/studio-insight-header
 */

import { useCallback } from 'react'
import { NavLink } from 'react-router-dom'
import type { StudioFlywheelStatus } from '@lyteboat/contracts/studio-flywheel'
import { studioApi } from './studio-api-client.ts'
import { StudioDateRange } from './studio-date-range.tsx'
import type { StudioDayRange } from './studio-days.ts'
import { RefreshIcon } from './studio-icons.tsx'
import { studioInsightMarkedDays } from './studio-insight-days.ts'
import { studioInsightStatusBadge } from './studio-insight-status-badge.ts'
import { STUDIO_INSIGHT_TABS, type StudioInsightTabId } from './studio-insight-workspace.ts'

function StudioInsightStatusBadgeView({ status }: { status: StudioFlywheelStatus | null }) {
  const badge = studioInsightStatusBadge(status)
  if (badge === null) return null
  return (
    <span className={`badge ${badge.tone}`} title={badge.title}>
      {badge.dot !== 'none' && <span className={`flywheel-dot ${badge.dot === 'accent' ? 'accent' : ''}`} />}
      {badge.text}
    </span>
  )
}

/**
 * @param range - the days the page shows; null until they are known.
 * @param today - the agent's today; null until it is known.
 * @param latestDay - the agent's latest day with a judged turn.
 * @param tabHref - where a tab's link goes.
 */
export function StudioInsightHeader({ agentId, activeTab, status, range, today, latestDay, tabHref, onSelectRange, onRefresh }: {
  agentId: string
  activeTab: StudioInsightTabId
  status: StudioFlywheelStatus | null
  range: StudioDayRange | null
  today: string | null
  latestDay: string | null
  tabHref(tab: StudioInsightTabId): string
  onSelectRange(range: StudioDayRange): void
  onRefresh(): void
}) {
  const loadMarkedDays = useCallback(async (month: string) => studioInsightMarkedDays(await studioApi.flywheelCalendar(agentId, month)), [agentId])

  return (
    <div className="flywheel-head">
      <h1 className="sr-only">业务洞察</h1>
      <nav aria-label="业务洞察分区" className="flywheel-tabs">
        {STUDIO_INSIGHT_TABS.map(tab => (
          <NavLink className={`flywheel-tab ${tab.id === activeTab ? 'active' : ''}`} key={tab.id} to={tabHref(tab.id)}>{tab.label}</NavLink>
        ))}
      </nav>
      <div className="flywheel-head-tools">
        <StudioInsightStatusBadgeView status={status} />
        {status !== null && range !== null && today !== null && (
          <>
            <StudioDateRange latestDay={latestDay} loadMarkedDays={loadMarkedDays} onSelect={onSelectRange} range={range} today={today} />
            <button aria-label="刷新" className="flywheel-icon-button" onClick={onRefresh} title="刷新" type="button"><RefreshIcon /></button>
          </>
        )}
      </div>
    </div>
  )
}
