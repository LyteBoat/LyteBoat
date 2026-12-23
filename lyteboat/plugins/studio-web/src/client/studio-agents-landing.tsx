/**
 * `/agents`: it reopens the agent the user last looked at, or the first one,
 * and keeps the query, so the days chosen elsewhere come along.
 * @module @lyteboat/studio-web/client/studio-agents-landing
 */

import { Navigate, useLocation } from 'react-router-dom'
import { useStudioAuth } from './studio-auth-context.tsx'
import { readStudioLastAgentId } from './studio-last-agent.ts'
import { useStudioShell } from './studio-shell.tsx'

/** The element of `/agents`. */
export function StudioAgentsLanding() {
  const { agents, agentsLoading, agentsError } = useStudioShell()
  const { user } = useStudioAuth()
  const { search } = useLocation()

  if (agentsLoading && agents.length === 0) return <div className="empty-surface">载入中…</div>
  if (agentsError !== null) return <div className="empty-surface">载入失败：{agentsError}</div>
  const lastAgentId = readStudioLastAgentId(user?.userId ?? '')
  const target = agents.find(agent => agent.id === lastAgentId) ?? agents[0]
  if (target === undefined) return <div className="empty-surface">还没有智能体</div>
  return <Navigate replace to={`/agents/${encodeURIComponent(target.id)}/overview${search}`} />
}
