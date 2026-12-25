/**
 * The 业务洞察 page, one agent's judged turns for whoever runs the business:
 * 总览, 能力雷达, 用户心智, and 日报. `/business` opens the agent the user last
 * looked at, or the first; `/business/:agentId` its first tab. The page is
 * routed only while the Studio shows the flywheel.
 * @module @lyteboat/studio-web/client/studio-insight-page
 */

import { Navigate, useLocation, useParams } from 'react-router-dom'
import { canEditStudioFlywheel, useStudioAuth } from './studio-auth-context.tsx'
import { StudioInsightMindTab } from './studio-insight-mind-tab.tsx'
import { StudioInsightOverviewTab } from './studio-insight-overview-tab.tsx'
import { StudioInsightRadarTab } from './studio-insight-radar-tab.tsx'
import { StudioInsightReportTab } from './studio-insight-report-tab.tsx'
import { STUDIO_INSIGHT_TABS, studioInsightPath, studioInsightTabOf, type StudioInsightTabId, type StudioInsightWorkspace } from './studio-insight-workspace.ts'
import { readStudioLastAgentId } from './studio-last-agent.ts'
import { studioAgentName, useStudioShell } from './studio-shell.tsx'

const DEFAULT_TAB = STUDIO_INSIGHT_TABS[0].id

function StudioInsightTabBody({ tab, workspace }: { tab: StudioInsightTabId; workspace: StudioInsightWorkspace }) {
  switch (tab) {
    case 'overview': return <StudioInsightOverviewTab workspace={workspace} />
    case 'radar': return <StudioInsightRadarTab workspace={workspace} />
    case 'mind': return <StudioInsightMindTab workspace={workspace} />
    case 'report': return <StudioInsightReportTab workspace={workspace} />
  }
}

/** The element of `/business`: the agent the user last opened, or the first, on the default tab. */
export function StudioInsightLanding() {
  const { agents, agentsLoading, agentsError } = useStudioShell()
  const { user } = useStudioAuth()
  const { search } = useLocation()

  if (agentsLoading && agents.length === 0) return <div className="flywheel-empty-page">载入中…</div>
  if (agentsError !== null) return <div className="flywheel-empty-page">载入失败：{agentsError}</div>
  const lastAgentId = readStudioLastAgentId(user?.userId ?? '')
  const target = agents.find(agent => agent.id === lastAgentId) ?? agents[0]
  if (target === undefined) return <div className="flywheel-empty-page">还没有智能体</div>
  return <Navigate replace to={studioInsightPath(target.id, DEFAULT_TAB, search)} />
}

/** The element of `/business/:agentId` and `/business/:agentId/:tab`; a path that names no tab goes to the default one. */
export function StudioInsightPage() {
  const { agentId = '', tab: segment } = useParams<{ agentId: string; tab?: string }>()
  const { search } = useLocation()
  const { user } = useStudioAuth()
  const { selectedAgent } = useStudioShell()
  const tab = studioInsightTabOf(segment)

  if (tab === null) return <Navigate replace to={studioInsightPath(agentId, DEFAULT_TAB, search)} />
  const workspace: StudioInsightWorkspace = {
    agentId,
    agentName: selectedAgent === null ? agentId : studioAgentName(selectedAgent),
    editable: canEditStudioFlywheel(user?.role),
  }
  return (
    <div className="flywheel-page">
      <div className="flywheel-body">
        <StudioInsightTabBody tab={tab} workspace={workspace} />
      </div>
    </div>
  )
}
