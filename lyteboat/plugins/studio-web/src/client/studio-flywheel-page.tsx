/**
 * The 飞轮 page, one agent's judged turns for whoever builds the agent: 对话明细
 * for every role, 深度评审 and 问题 for editors and admins. `/rsi` opens the
 * agent the user last looked at when the flywheel knows it, else the first it
 * knows; `/rsi/:agentId` its first tab; a tab the user may not see turns back
 * to 对话明细. The days are in the URL; a URL without them gets the agent's
 * latest day with a judged turn, or its today. The head is the one 业务洞察
 * has; the 问题 tab carries the count of issues nobody decided about. The
 * page shows one drawer at a time and is routed only while the Studio shows
 * the flywheel.
 * @module @lyteboat/studio-web/client/studio-flywheel-page
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { studioApi } from './studio-api-client.ts'
import { canEditStudioFlywheel, useStudioAuth } from './studio-auth-context.tsx'
import { useStudioReading } from './studio-call-state.ts'
import { studioWithDayRange, type StudioDayRange } from './studio-days.ts'
import { StudioFlywheelDrawerHost } from './studio-flywheel-drawer-host.tsx'
import { studioFlywheelHeaderTabs } from './studio-flywheel-header-tabs.ts'
import { StudioFlywheelIssuesTab } from './studio-flywheel-issues-tab.tsx'
import { StudioFlywheelReviewsTab } from './studio-flywheel-reviews-tab.tsx'
import { StudioFlywheelTurnsTab } from './studio-flywheel-turns-tab.tsx'
import {
  STUDIO_FLYWHEEL_TABS, studioFlywheelDaysSearch, studioFlywheelIssuesPath, studioFlywheelPath, studioFlywheelTabOf, studioFlywheelTurnsPath,
  type StudioFlywheelDrawer, type StudioFlywheelTabId, type StudioFlywheelWorkspace,
} from './studio-flywheel-workspace.ts'
import { studioInsightDaysIn, studioInsightOpeningDay } from './studio-insight-days.ts'
import { StudioInsightHeader } from './studio-insight-header.tsx'
import { StudioInsightLoadError } from './studio-insight-primitives.tsx'
import { useStudioInsightReading } from './studio-insight-reading.ts'
import { StudioInsightScoringOff, useStudioInsightScoringWatch } from './studio-insight-scoring-frame.tsx'
import { isStudioInsightScoringUnderWay } from './studio-insight-status-badge.ts'
import { studioInsightLandingAgentId } from './studio-insight-workspace.ts'
import { readStudioLastAgentId } from './studio-last-agent.ts'

const DEFAULT_TAB = STUDIO_FLYWHEEL_TABS[0].id

function StudioFlywheelTabBody({ tab, workspace }: { tab: StudioFlywheelTabId; workspace: StudioFlywheelWorkspace }) {
  switch (tab) {
    case 'turns': return <StudioFlywheelTurnsTab workspace={workspace} />
    case 'reviews': return <StudioFlywheelReviewsTab workspace={workspace} />
    case 'issues': return <StudioFlywheelIssuesTab workspace={workspace} />
  }
}

/** The element of `/rsi`: the agent the user last opened when the flywheel knows it, else the first it knows, on the default tab. */
export function StudioFlywheelLanding() {
  const { user } = useStudioAuth()
  const agents = useStudioReading(studioApi.flywheelAgents)

  if (agents.answer === null) return <div className="flywheel-empty-page">{agents.error === null ? '载入中…' : `载入失败：${agents.error}`}</div>
  const agentId = studioInsightLandingAgentId(agents.answer.agents, readStudioLastAgentId(user?.userId ?? ''))
  if (agentId === null) return <div className="flywheel-empty-page">没有接入飞轮的智能体</div>
  return <Navigate replace to={studioFlywheelPath(agentId, DEFAULT_TAB)} />
}

function StudioFlywheelAgentPage({ agentId, tab, editable }: { agentId: string; tab: StudioFlywheelTabId; editable: boolean }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const [refreshKey, setRefreshKey] = useState(0)
  const [drawer, setDrawer] = useState<StudioFlywheelDrawer | null>(null)
  const reloadWorkspace = useCallback(() => setRefreshKey(key => key + 1), [])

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
  useStudioInsightScoringWatch(isStudioInsightScoringUnderWay(status.answer), status.reload, reloadWorkspace)

  const selectRange = useCallback((next: StudioDayRange) => setSearchParams(current => studioWithDayRange(current, next), { replace: true }), [setSearchParams])
  const agentName = agent?.name ?? agentId
  const daysSearch = range === null ? '' : `?${studioWithDayRange(new URLSearchParams(), range).toString()}`
  // The tabs wait for the scoring state and the days, so none of them reads with a day the URL has not got yet.
  const workspace: StudioFlywheelWorkspace | null = status.answer === null || range === null ? null : {
    agentId,
    agentName,
    editable,
    range,
    alignment: alignment.answer,
    status: status.answer,
    refreshKey,
    selectRange,
    openDrawer: setDrawer,
    reloadWorkspace,
    openTurns: (filter) => {
      setDrawer(null)
      void navigate(studioFlywheelTurnsPath(agentId, range, filter))
    },
    openIssues: () => void navigate(studioFlywheelIssuesPath(agentId, undefined, range)),
    onReviewCreated: (reviewId) => {
      reloadWorkspace()
      void navigate(studioFlywheelPath(agentId, 'reviews', daysSearch))
      setDrawer({ kind: 'review', reviewId })
    },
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
        onRefresh={reloadWorkspace}
        onSelectRange={selectRange}
        range={range}
        status={status.answer}
        tabHref={id => studioFlywheelPath(agentId, id, daysSearch)}
        tabs={studioFlywheelHeaderTabs(editable, status.answer?.openIssues ?? null)}
        title="飞轮"
        today={today}
      />
      {alignment.loading && alignment.answer !== null && <div aria-hidden="true" className="flywheel-loading-line" />}
      <div className="flywheel-body">
        {loadError !== null && <StudioInsightLoadError error={loadError} onRetry={reloadWorkspace} />}
        {loadError === null && workspace === null && !unknownAgent && <div className="empty-surface">载入中…</div>}
        {unknownAgent && <div className="flywheel-empty-page">{agentId} 没有接入飞轮</div>}
        {status.answer !== null && !scored && <StudioInsightScoringOff agentId={agentId} agentName={agentName} editable={editable} hasHistory={hasHistory} onEnabled={reloadWorkspace} />}
        {workspace !== null && readable && <StudioFlywheelTabBody tab={tab} workspace={workspace} />}
      </div>
      {drawer !== null && workspace !== null && <StudioFlywheelDrawerHost context={workspace} drawer={drawer} onClose={() => setDrawer(null)} />}
    </div>
  )
}

/**
 * The element of `/rsi/:agentId` and `/rsi/:agentId/:tab`. A path that names no tab, or one the user may not see, goes to the tab the user gets
 * with the days alone; another agent mounts a new page, so no reading and no drawer of the previous agent stays on screen.
 */
export function StudioFlywheelPage() {
  const { agentId = '', tab: segment } = useParams<{ agentId: string; tab?: string }>()
  const { search } = useLocation()
  const { user } = useStudioAuth()
  const editable = canEditStudioFlywheel(user?.role)
  const tab = studioFlywheelTabOf(segment, editable)

  if (tab !== segment) return <Navigate replace to={studioFlywheelPath(agentId, tab, studioFlywheelDaysSearch(search))} />
  return <StudioFlywheelAgentPage agentId={agentId} editable={editable} key={agentId} tab={tab} />
}
