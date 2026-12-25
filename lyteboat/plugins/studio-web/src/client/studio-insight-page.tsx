/**
 * The 业务洞察 page, one agent's judged turns for whoever runs the business:
 * 总览, 能力雷达, 用户心智, and 日报. `/business` opens the agent the user last
 * looked at when the flywheel knows it, else the first it knows;
 * `/business/:agentId` its first tab. The days are in the URL; a URL without
 * them gets the agent's latest day with a judged turn, or its today. The page
 * is routed only while the Studio shows the flywheel.
 * @module @lyteboat/studio-web/client/studio-insight-page
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { studioApi } from './studio-api-client.ts'
import { canEditStudioFlywheel, useStudioAuth } from './studio-auth-context.tsx'
import { useStudioPolling, useStudioReading } from './studio-call-state.ts'
import { studioWithDayRange, type StudioDayRange } from './studio-days.ts'
import { studioInsightDaysIn, studioInsightOpeningDay } from './studio-insight-days.ts'
import { StudioInsightHeader } from './studio-insight-header.tsx'
import { StudioInsightMindTab } from './studio-insight-mind-tab.tsx'
import { StudioInsightOverviewTab } from './studio-insight-overview-tab.tsx'
import { StudioInsightLoadError } from './studio-insight-primitives.tsx'
import { StudioInsightRadarTab } from './studio-insight-radar-tab.tsx'
import { useStudioInsightReading } from './studio-insight-reading.ts'
import { StudioInsightReportTab } from './studio-insight-report-tab.tsx'
import { isStudioInsightScoringUnderWay } from './studio-insight-status-badge.ts'
import { STUDIO_INSIGHT_TABS, studioInsightLandingAgentId, studioInsightPath, studioInsightTabOf, type StudioInsightTabId, type StudioInsightWorkspace } from './studio-insight-workspace.ts'
import { readStudioLastAgentId } from './studio-last-agent.ts'

const DEFAULT_TAB = STUDIO_INSIGHT_TABS[0].id
const STATUS_POLL_MS = 2500

function StudioInsightTabBody({ tab, workspace }: { tab: StudioInsightTabId; workspace: StudioInsightWorkspace }) {
  switch (tab) {
    case 'overview': return <StudioInsightOverviewTab workspace={workspace} />
    case 'radar': return <StudioInsightRadarTab workspace={workspace} />
    case 'mind': return <StudioInsightMindTab workspace={workspace} />
    case 'report': return <StudioInsightReportTab workspace={workspace} />
  }
}

/** The element of `/business`: the agent the user last opened when the flywheel knows it, else the first it knows, on the default tab. */
export function StudioInsightLanding() {
  const { user } = useStudioAuth()
  const { search } = useLocation()
  const agents = useStudioReading(studioApi.flywheelAgents)

  if (agents.answer === null) return <div className="flywheel-empty-page">{agents.error === null ? '载入中…' : `载入失败：${agents.error}`}</div>
  const agentId = studioInsightLandingAgentId(agents.answer.agents, readStudioLastAgentId(user?.userId ?? ''))
  if (agentId === null) return <div className="flywheel-empty-page">没有接入飞轮的智能体</div>
  return <Navigate replace to={studioInsightPath(agentId, DEFAULT_TAB, search)} />
}

/** What the page says while the agent's turns are not scored: a line above the earlier data, or, with no data at all, only that. */
function StudioInsightScoringOff({ agentName, hasHistory }: { agentName: string; hasHistory: boolean }) {
  if (hasHistory) return <div className="flywheel-notice flywheel-notice-action">飞轮已关闭，新对话不再分析，下面是关闭前的数据。</div>
  return (
    <div className="flywheel-empty-page">
      <p style={{ margin: 0 }}>{agentName}没有开启飞轮</p>
    </div>
  )
}

/**
 * Read a day's scoring state again while its scoring is under way, and the whole page once when it ends, so the figures on screen are the finished day's.
 * @param analysing - whether scoring jobs of the day are queued or running under a scoring process.
 * @param readStatus - reads the scoring state again.
 * @param reloadPage - reads the whole page again.
 */
function useStudioInsightScoringWatch(analysing: boolean, readStatus: () => Promise<void>, reloadPage: () => void): void {
  const wasAnalysing = useRef(false)
  useStudioPolling(analysing, readStatus, STATUS_POLL_MS)
  useEffect(() => {
    if (analysing) wasAnalysing.current = true
    else if (wasAnalysing.current) {
      wasAnalysing.current = false
      reloadPage()
    }
  }, [analysing, reloadPage])
}

function StudioInsightAgentPage({ agentId, tab }: { agentId: string; tab: StudioInsightTabId }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const { user } = useStudioAuth()
  const [refreshKey, setRefreshKey] = useState(0)
  const reload = useCallback(() => setRefreshKey(key => key + 1), [])

  const agents = useStudioInsightReading(studioApi.flywheelAgents, refreshKey)
  const agent = agents.answer?.agents.find(candidate => candidate.agentId === agentId) ?? null
  const known = agent !== null
  const availability = useStudioInsightReading(useMemo(() => (known ? () => studioApi.flywheelAvailability(agentId) : null), [known, agentId]), refreshKey)
  const today = availability.answer?.today ?? null
  const range = today === null ? null : studioInsightDaysIn(searchParams, today)
  const fromDay = range?.fromDay ?? null
  const toDay = range?.toDay ?? null
  const openingDay = availability.answer === null || range !== null ? null : studioInsightOpeningDay(availability.answer)

  useEffect(() => {
    if (openingDay === null) return
    setSearchParams(current => studioWithDayRange(current, { fromDay: openingDay, toDay: openingDay }), { replace: true })
  }, [openingDay, setSearchParams])

  const status = useStudioInsightReading(useMemo(() => (known && toDay !== null ? () => studioApi.flywheelStatus(agentId, toDay) : null), [known, agentId, toDay]), refreshKey)
  const scored = status.answer?.evaluationEnabled ?? false
  const hasHistory = (availability.answer?.latestDay ?? null) !== null
  const readable = known && (scored || hasHistory)
  const alignment = useStudioInsightReading(
    useMemo(() => (readable && fromDay !== null && toDay !== null ? () => studioApi.flywheelAlignment(agentId, { fromDay, toDay }) : null), [readable, agentId, fromDay, toDay]),
    refreshKey,
  )
  useStudioInsightScoringWatch(isStudioInsightScoringUnderWay(status.answer), status.reload, reload)

  const selectRange = useCallback((next: StudioDayRange) => setSearchParams(current => studioWithDayRange(current, next), { replace: true }), [setSearchParams])
  const agentName = agent?.name ?? agentId
  const daysSearch = range === null ? '' : `?${studioWithDayRange(new URLSearchParams(), range).toString()}`
  // The tabs wait for the scoring state: until it is read the page cannot tell an agent that is scored from one that never was.
  const workspace: StudioInsightWorkspace | null = status.answer === null || range === null ? null : {
    agentId,
    agentName,
    editable: canEditStudioFlywheel(user?.role),
    range,
    alignment: alignment.answer,
    refreshKey,
    selectRange,
    reload,
  }
  const loadError = agents.error ?? availability.error ?? status.error ?? alignment.error
  const unknownAgent = agents.answer !== null && !known

  return (
    <div className="flywheel-page">
      <StudioInsightHeader
        activeTab={tab}
        agentId={agentId}
        latestDay={availability.answer?.latestDay ?? null}
        onRefresh={reload}
        onSelectRange={selectRange}
        range={range}
        status={status.answer}
        tabHref={id => studioInsightPath(agentId, id, daysSearch)}
        today={today}
      />
      {alignment.loading && alignment.answer !== null && <div aria-hidden="true" className="flywheel-loading-line" />}
      <div className="flywheel-body">
        {loadError !== null && <StudioInsightLoadError error={loadError} onRetry={reload} />}
        {loadError === null && workspace === null && !unknownAgent && <div className="empty-surface">载入中…</div>}
        {unknownAgent && <div className="flywheel-empty-page">{agentId} 没有接入飞轮</div>}
        {status.answer !== null && !scored && <StudioInsightScoringOff agentName={agentName} hasHistory={hasHistory} />}
        {workspace !== null && readable && <StudioInsightTabBody tab={tab} workspace={workspace} />}
      </div>
    </div>
  )
}

/** The element of `/business/:agentId` and `/business/:agentId/:tab`; a path that names no tab goes to the default one, and another agent mounts a new page, so nothing of the previous agent stays on screen. */
export function StudioInsightPage() {
  const { agentId = '', tab: segment } = useParams<{ agentId: string; tab?: string }>()
  const { search } = useLocation()
  const tab = studioInsightTabOf(segment)

  if (tab === null) return <Navigate replace to={studioInsightPath(agentId, DEFAULT_TAB, search)} />
  return <StudioInsightAgentPage agentId={agentId} key={agentId} tab={tab} />
}
