/**
 * The 业务洞察 page, one agent's judged turns for whoever runs the business:
 * 总览, 能力雷达, 用户心智, and 日报. `/business` opens the agent the user last
 * looked at when the flywheel knows it, else the first it knows;
 * `/business/:agentId` its first tab. The days are in the URL; a URL without
 * them gets the agent's latest day with a judged turn, or its today. The page
 * is routed only while the Studio shows the flywheel.
 * @module @lyteboat/studio-web/client/studio-insight-page
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { studioApi } from './studio-api-client.ts'
import { canEditStudioFlywheel, useStudioAuth } from './studio-auth-context.tsx'
import { useStudioReading } from './studio-call-state.ts'
import { studioWithDayRange, type StudioDayRange } from './studio-days.ts'
import { StudioFlywheelDrawerHost } from './studio-flywheel-drawer-host.tsx'
import { studioFlywheelPath, type StudioFlywheelDrawer, type StudioFlywheelDrawerContext } from './studio-flywheel-workspace.ts'
import { studioInsightDaysIn, studioInsightOpeningDay } from './studio-insight-days.ts'
import { StudioInsightHeader } from './studio-insight-header.tsx'
import { StudioInsightMindTab } from './studio-insight-mind-tab.tsx'
import { StudioInsightOverviewTab } from './studio-insight-overview-tab.tsx'
import { StudioInsightLoadError } from './studio-insight-primitives.tsx'
import { StudioInsightRadarTab } from './studio-insight-radar-tab.tsx'
import { useStudioInsightReading } from './studio-insight-reading.ts'
import { StudioInsightReportTab } from './studio-insight-report-tab.tsx'
import { StudioInsightScoringOff, useStudioInsightScoringWatch } from './studio-insight-scoring-frame.tsx'
import { isStudioInsightScoringUnderWay } from './studio-insight-status-badge.ts'
import { STUDIO_INSIGHT_TABS, studioInsightLandingAgentId, studioInsightPath, studioInsightTabOf, type StudioInsightTabId, type StudioInsightWorkspace } from './studio-insight-workspace.ts'
import { readStudioLastAgentId } from './studio-last-agent.ts'

const DEFAULT_TAB = STUDIO_INSIGHT_TABS[0].id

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

function StudioInsightAgentPage({ agentId, tab }: { agentId: string; tab: StudioInsightTabId }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const { user } = useStudioAuth()
  const editable = canEditStudioFlywheel(user?.role)
  const [refreshKey, setRefreshKey] = useState(0)
  const [drawer, setDrawer] = useState<StudioFlywheelDrawer | null>(null)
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
    editable,
    range,
    alignment: alignment.answer,
    openIssues: status.answer.openIssues,
    refreshKey,
    selectRange,
    reload,
    openDrawer: setDrawer,
  }
  const drawerContext: StudioFlywheelDrawerContext = {
    agentId,
    editable,
    openDrawer: setDrawer,
    reloadWorkspace: reload,
    // A review runs on the 飞轮 page, so that is where the user goes to watch it.
    onReviewCreated: () => void navigate(studioFlywheelPath(agentId, 'reviews', daysSearch)),
  }
  const loadError = agents.error ?? availability.error ?? status.error ?? alignment.error
  const unknownAgent = agents.answer !== null && !known

  return (
    <div className="flywheel-page">
      <StudioInsightHeader
        activeTab={tab}
        agentId={agentId}
        latestDay={availability.answer?.latestDay ?? null}
        onOpenRun={() => { if (toDay !== null) setDrawer({ kind: 'run', day: toDay, agentName }) }}
        onRefresh={reload}
        onSelectRange={selectRange}
        range={range}
        status={status.answer}
        tabHref={id => studioInsightPath(agentId, id, daysSearch)}
        tabs={STUDIO_INSIGHT_TABS}
        title="业务洞察"
        today={today}
      />
      {alignment.loading && alignment.answer !== null && <div aria-hidden="true" className="flywheel-loading-line" />}
      <div className="flywheel-body">
        {loadError !== null && <StudioInsightLoadError error={loadError} onRetry={reload} />}
        {loadError === null && workspace === null && !unknownAgent && <div className="empty-surface">载入中…</div>}
        {unknownAgent && <div className="flywheel-empty-page">{agentId} 没有接入飞轮</div>}
        {status.answer !== null && !scored && <StudioInsightScoringOff agentId={agentId} agentName={agentName} editable={editable} hasHistory={hasHistory} onEnabled={reload} />}
        {workspace !== null && readable && <StudioInsightTabBody tab={tab} workspace={workspace} />}
      </div>
      {drawer !== null && <StudioFlywheelDrawerHost context={drawerContext} drawer={drawer} onClose={() => setDrawer(null)} />}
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
