/**
 * The head the 业务洞察 page and the 飞轮 page share, one row: the tabs on the
 * left; on the right the agent's scoring state, the days, 「运行」, and the
 * refresh. The days, 「运行」, and the refresh show once the scoring state and
 * the days are known; a tab whose content does not follow the days shows no
 * date control.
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
 * @param title - the page's name, for screen readers only.
 * @param tabs - the tabs the user sees; `count` is set after a tab's label, and an `undated` tab hides the date control while it is the active one.
 * @param range - the days the page shows; null until they are known.
 * @param today - the agent's today; null until it is known.
 * @param latestDay - the agent's latest day with a judged turn.
 * @param tabHref - where a tab's link goes.
 * @param onOpenRun - opens the 运行 drawer.
 */
export function StudioInsightHeader<TabId extends string>({ title, agentId, tabs, activeTab, status, range, today, latestDay, tabHref, onSelectRange, onOpenRun, onRefresh }: {
  title: string
  agentId: string
  tabs: readonly { id: TabId; label: string; count?: string; undated?: boolean }[]
  activeTab: TabId
  status: StudioFlywheelStatus | null
  range: StudioDayRange | null
  today: string | null
  latestDay: string | null
  tabHref(tab: TabId): string
  onSelectRange(range: StudioDayRange): void
  onOpenRun(): void
  onRefresh(): void
}) {
  const loadMarkedDays = useCallback(async (month: string) => studioInsightMarkedDays(await studioApi.flywheelCalendar(agentId, month)), [agentId])
  const dated = tabs.find(tab => tab.id === activeTab)?.undated !== true

  return (
    <div className="flywheel-head">
      <h1 className="sr-only">{title}</h1>
      <nav aria-label={`${title}分区`} className="flywheel-tabs">
        {tabs.map(tab => (
          <NavLink className={`flywheel-tab ${tab.id === activeTab ? 'active' : ''}`} key={tab.id} to={tabHref(tab.id)}>
            {tab.label}
            {tab.count !== undefined && <span className="flywheel-count">{tab.count}</span>}
          </NavLink>
        ))}
      </nav>
      <div className="flywheel-head-tools">
        <StudioInsightStatusBadgeView status={status} />
        {status !== null && range !== null && today !== null && (
          <>
            {dated && <StudioDateRange latestDay={latestDay} loadMarkedDays={loadMarkedDays} onSelect={onSelectRange} range={range} today={today} />}
            <button className="btn" onClick={onOpenRun} type="button">运行</button>
            <button aria-label="刷新" className="flywheel-icon-button" onClick={onRefresh} title="刷新" type="button"><RefreshIcon /></button>
          </>
        )}
      </div>
    </div>
  )
}
