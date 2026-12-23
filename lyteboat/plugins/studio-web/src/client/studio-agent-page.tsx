/**
 * An agent's workspace at `/agents/:agentId/:section`: the context bar (the
 * agent's name, id, and description) over the section tabs, then the section:
 * 概览, 技能, 工具, or 会话. An unknown section opens the overview. A section
 * mounts per agent, so switching agents starts it fresh.
 * @module @lyteboat/studio-web/client/studio-agent-page
 */

import { NavLink, Navigate, useLocation, useParams } from 'react-router-dom'
import type { StudioAgent } from '@lyteboat/contracts/studio'
import { StudioAgentOverview } from './studio-agent-overview.tsx'
import { StudioAgentSessions } from './studio-agent-sessions.tsx'
import { StudioAgentSkills } from './studio-agent-skills.tsx'
import { StudioAgentTools } from './studio-agent-tools.tsx'
import { studioAgentName, useStudioShell } from './studio-shell.tsx'
import { StudioTimeZoneGate } from './studio-time-zone-gate.tsx'

const STUDIO_AGENT_SECTIONS = [
  { id: 'overview', label: '概览' },
  { id: 'skills', label: '技能' },
  { id: 'tools', label: '工具' },
  { id: 'sessions', label: '会话' },
] as const

type StudioAgentSection = typeof STUDIO_AGENT_SECTIONS[number]

function StudioAgentContextBar({ agent }: { agent: StudioAgent }) {
  return (
    <section className="workspace-context-bar">
      <div className="workspace-context-head">
        <div className="workspace-context-copy">
          <div className="workspace-context-title-row">
            <h1>{studioAgentName(agent)}</h1>
            <span className="workspace-context-meta-inline"><span>{agent.id}</span></span>
          </div>
          {agent.description !== undefined && agent.description !== '' && <p title={agent.description}>{agent.description}</p>}
        </div>
      </div>
      <nav aria-label="智能体页签" className="workspace-tab-row">
        {STUDIO_AGENT_SECTIONS.map(({ id, label }) => (
          <NavLink className={({ isActive }) => `workspace-tab ${isActive ? 'active' : ''}`} key={id} to={`/agents/${agent.id}/${id}`}>{label}</NavLink>
        ))}
      </nav>
    </section>
  )
}

function StudioAgentSectionView({ agent, section }: { agent: StudioAgent; section: StudioAgentSection['id'] }) {
  const { key: locationKey, search } = useLocation()
  switch (section) {
    case 'overview': return <StudioTimeZoneGate><StudioAgentOverview agent={agent} key={agent.id} /></StudioTimeZoneGate>
    case 'skills': return <StudioAgentSkills agent={agent} key={agent.id} />
    case 'tools': return <StudioAgentTools agentId={agent.id} key={agent.id} />
    // A link into the sessions carries its conditions in the URL, which the list reads as it mounts; the tab's own link carries none and leaves the list as it is.
    case 'sessions': return <StudioAgentSessions agentId={agent.id} key={JSON.stringify([agent.id, search === '' ? '' : locationKey])} />
  }
}

/** Why the workspace has no agent to show. */
function StudioAgentMissing({ agentId }: { agentId: string }) {
  const { agentsLoading, agentsError, failures } = useStudioShell()
  const failure = failures.find(item => item.id === agentId)
  if (agentsLoading) return <div className="empty-surface">载入中…</div>
  if (agentsError !== null) return <div className="empty-surface">载入失败：{agentsError}</div>
  return <div className="empty-surface">{failure === undefined ? '没有这个智能体' : `挂载失败：${failure.reason}`}</div>
}

/** The page at `/agents/:agentId/:section`. */
export function StudioAgentPage() {
  const { agentId, section } = useParams<{ agentId: string; section: string }>()
  const { selectedAgent } = useStudioShell()
  const active = STUDIO_AGENT_SECTIONS.find(item => item.id === section)

  if (agentId === undefined) return <Navigate replace to="/" />
  if (active === undefined) return <Navigate replace to={`/agents/${agentId}/overview`} />
  if (selectedAgent === null) return <StudioAgentMissing agentId={agentId} />
  return (
    <div className="workspace-page workspace-page-split">
      <div aria-atomic="true" aria-live="polite" className="sr-only">{`${studioAgentName(selectedAgent)}，${active.label}`}</div>
      <StudioAgentContextBar agent={selectedAgent} />
      <StudioAgentSectionView agent={selectedAgent} section={active.id} />
    </div>
  )
}
