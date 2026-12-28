/**
 * The Studio's frame: the top bar (brand, 概览, 轻舟, 评测, 飞轮, 业务洞察,
 * 山海图, theme, system drawer, account), the agent rail on the left of the
 * pages that work on one agent, the page, and, under `/agents`, the dock on
 * the right for whoever may talk to an agent. `/users` and `/system` open the
 * system drawer over the overview. 飞轮 and 业务洞察 are listed only while the
 * Studio shows the flywheel. Pages read the agents, the Studio's time zone, whether the
 * flywheel is shown, and the dock's opener through {@link useStudioShell}.
 * @module @lyteboat/studio-web/client/studio-shell
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Link, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom'
import type { StudioAgent, StudioAgentFailure } from '@lyteboat/contracts/studio'
import { StudioAccountMenu } from './studio-account-menu.tsx'
import { studioApi } from './studio-api-client.ts'
import { canEditStudioFlywheel, canManageStudioUsers, canTestStudioAgents, useStudioAuth } from './studio-auth-context.tsx'
import { useStudioReading } from './studio-call-state.ts'
import { StudioChatConversationsProvider } from './studio-chat-conversations.tsx'
import { StudioChatDock } from './studio-chat-dock.tsx'
import { StudioCollapsedRail, StudioRailToggle, useStudioRailCollapse } from './studio-collapsible-rail.tsx'
import { useStudioDockWidth } from './studio-dock-width.ts'
import { isStudioFlywheelShown } from './studio-flywheel-score-gate.ts'
import { STUDIO_FLYWHEEL_PATH, studioFlywheelDaysSearch, studioFlywheelPath, studioFlywheelTabOf } from './studio-flywheel-workspace.ts'
import { ChatIcon, GearIcon, LyteboatMarkIcon, RefreshIcon, SearchIcon } from './studio-icons.tsx'
import { STUDIO_INSIGHT_PATH, STUDIO_INSIGHT_TABS, studioInsightPath, studioInsightTabOf } from './studio-insight-workspace.ts'
import { keepStudioLastAgentId } from './studio-last-agent.ts'
import { StudioSystemDrawer, type StudioSystemDrawerTab } from './studio-system-drawer.tsx'
import { studioTextMatches } from './studio-text-filter.ts'
import { StudioThemeToggle } from './studio-theme-toggle.tsx'
import './studio-lyteboat-shell.css'

/** What the shell gives its pages. */
interface StudioShellContextValue {
  /** The mounted agents, in the rail's order. */
  agents: StudioAgent[]
  /** The agents that failed to mount, and why. */
  failures: StudioAgentFailure[]
  agentsLoading: boolean
  /** Why the last reading of the agents failed; null while one runs. */
  agentsError: string | null
  refreshAgents(): Promise<void>
  /** The agent the URL names, under `/agents`, `/evals`, and `/business`; null when it names none that is mounted. */
  selectedAgent: StudioAgent | null
  /** The section of `/agents/:agentId/:section`; `overview` elsewhere. */
  activeSection: string
  /** Opens the dock; null on a page without one. */
  openDock: (() => void) | null
  /** The IANA zone the Studio counts its days in; null until it is read. */
  timeZone: string | null
  /** Why the zone could not be read. */
  timeZoneError: string | null
  /** Reads the zone again. */
  readTimeZone(): Promise<void>
  /** Whether the Studio shows the flywheel's pages and scores; null until that is read, false when it could not be. */
  flywheelShown: boolean | null
}

const StudioShellContext = createContext<StudioShellContextValue | null>(null)

/** The shell's state, for a page inside it. */
export function useStudioShell(): StudioShellContextValue {
  const shell = useContext(StudioShellContext)
  if (shell === null) throw new Error('useStudioShell must be used inside StudioShell')
  return shell
}

type StudioMainStyle = CSSProperties & { '--decision-dock-width': string }

const DEFAULT_SECTION = 'overview'
const DOCK_DEFAULT_WIDTH = 380
const DOCK_WIDTH_BOUNDS = { min: 320, max: 560 }
const STUDIO_AGENTS_NONE: Pick<StudioShellContextValue, 'agents' | 'failures'> = { agents: [], failures: [] }

const STUDIO_TOP_NAV: readonly { label: string; to: string; isActive(pathname: string): boolean; flywheel?: true }[] = [
  // /system and /users show the overview behind the system drawer.
  { label: '概览', to: '/', isActive: pathname => ['/', '/system', '/users'].includes(pathname) },
  { label: '轻舟', to: '/agents', isActive: pathname => isStudioPathUnder('/agents', pathname) },
  { label: '评测', to: '/evals', isActive: pathname => isStudioPathUnder('/evals', pathname) },
  { label: '飞轮', to: STUDIO_FLYWHEEL_PATH, isActive: pathname => isStudioPathUnder(STUDIO_FLYWHEEL_PATH, pathname), flywheel: true },
  { label: '业务洞察', to: STUDIO_INSIGHT_PATH, isActive: pathname => isStudioPathUnder(STUDIO_INSIGHT_PATH, pathname), flywheel: true },
  { label: '山海图', to: '/ontology', isActive: pathname => pathname === '/ontology' || pathname.startsWith('/ontology/') },
]

function isStudioPathUnder(root: string, pathname: string): boolean {
  return pathname === root || pathname.startsWith(`${root}/`)
}

function studioDrawerTabAt(pathname: string): StudioSystemDrawerTab | null {
  if (pathname === '/system') return 'runtime'
  if (pathname === '/users') return 'users'
  return null
}

/** The name the pages show for an agent. */
export function studioAgentName(agent: StudioAgent): string {
  return agent.name ?? agent.id
}

/** The texts a search of the agents looks in: the name, the id, and the description. */
function studioAgentSearchFields(agent: StudioAgent): string[] {
  return [studioAgentName(agent), agent.id, agent.description ?? '']
}

async function readStudioAgents(): Promise<Pick<StudioShellContextValue, 'agents' | 'failures'>> {
  const answer = await studioApi.agents()
  return {
    agents: [...answer.agents].sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id)),
    failures: answer.failures,
  }
}

type StudioAgentsState = Pick<StudioShellContextValue, 'agents' | 'failures' | 'agentsLoading' | 'agentsError' | 'refreshAgents'>

/** The catalog's agents in the rail's order (`order`, then id), the ones that failed, and a refresh; read on mount. */
function useStudioAgents(): StudioAgentsState {
  const reading = useStudioReading(readStudioAgents)
  const { agents, failures } = reading.answer ?? STUDIO_AGENTS_NONE
  return { agents, failures, agentsLoading: reading.loading, agentsError: reading.loading ? null : reading.error, refreshAgents: reading.reload }
}

/** Whether the dock is open, its width, and the rail's button, which takes the focus back when the dock collapses. */
function useStudioDock(userId: string) {
  const [open, setOpen] = useState(false)
  const [width, setWidth] = useStudioDockWidth(`lyteboat-studio:dock-width:${userId}`, DOCK_DEFAULT_WIDTH, DOCK_WIDTH_BOUNDS)
  const railRef = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)

  useEffect(() => {
    if (open || !returnFocus.current) return
    returnFocus.current = false
    railRef.current?.focus()
  }, [open])
  const show = useCallback(() => setOpen(true), [])
  const collapse = useCallback(() => {
    returnFocus.current = true
    setOpen(false)
  }, [])
  return { open, show, collapse, width, setWidth, railRef }
}

/** @param flywheelShown - whether the entries of the flywheel's pages are listed. */
function StudioTopBar({ drawerOpen, openDrawer, flywheelShown }: { drawerOpen: boolean; openDrawer(): void; flywheelShown: boolean }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { user, loginRequired, signOut } = useStudioAuth()
  return (
    <header className="studio-topbar">
      <button className="studio-brand" onClick={() => void navigate('/')} type="button">
        <div className="studio-brand-mark"><LyteboatMarkIcon /></div>
        <div className="studio-brand-copy">
          <strong>Lyteboat Studio</strong>
          <span>智能体与本体工作台</span>
        </div>
      </button>

      <nav aria-label="主导航" className="studio-topnav">
        {STUDIO_TOP_NAV.filter(item => item.flywheel !== true || flywheelShown).map((item) => {
          const active = item.isActive(pathname)
          return (
            <Link aria-current={active ? 'page' : undefined} className={`studio-topnav-item ${active ? 'active' : ''}`} key={item.to} to={item.to}>
              <span className="studio-topnav-label" data-label={item.label}>{item.label}</span>
            </Link>
          )
        })}
      </nav>

      <div className="studio-topbar-tools">
        <StudioThemeToggle className="studio-topbar-tool" />
        <button aria-expanded={drawerOpen} aria-haspopup="dialog" aria-label="系统" className="studio-topbar-tool" data-tip="系统" onClick={openDrawer} type="button"><GearIcon /></button>
        {loginRequired && user !== null && (
          <>
            <span aria-hidden="true" className="studio-topbar-divider" />
            <StudioAccountMenu onSignOut={signOut} user={user} />
          </>
        )}
      </div>
    </header>
  )
}

/** What the 「偏离发布」 badge explains: both versions, and what the release lock's problem is. */
function studioDeviationText(agent: StudioAgent): string {
  return [
    `当前版本：${agent.version ?? '未标'}`,
    `发布锁版本：${agent.release?.version ?? '读不出'}`,
    agent.releaseProblem === undefined ? '目录内容和发布锁不同，按锁启动的服务会拒绝它' : `发布锁读不出：${agent.releaseProblem}`,
  ].join('\n')
}

function StudioRailCard({ agent, active, to }: { agent: StudioAgent; active: boolean; to: string }) {
  const deviates = agent.deviates || agent.releaseProblem !== undefined
  return (
    <Link aria-current={active ? 'page' : undefined} className={`agent-radar-card ${active ? 'active' : ''}${deviates ? ' studio-radar-badged' : ''}`} to={to}>
      <strong>{studioAgentName(agent)}</strong>
      <span className="agent-radar-card-id">{agent.id}</span>
      {deviates && <span className="badge warn studio-radar-badge" title={studioDeviationText(agent)}>偏离发布</span>}
    </Link>
  )
}

function StudioFailedCard({ failure }: { failure: StudioAgentFailure }) {
  return (
    <div className="agent-radar-card studio-radar-badged">
      <strong>{failure.id}</strong>
      <span className="agent-radar-card-id">{failure.id}</span>
      <span className="badge err studio-radar-badge" title={failure.reason}>挂载失败</span>
    </div>
  )
}

/** @param agentPath - where picking an agent goes. */
function StudioAgentRail({ state, selectedAgent, agentPath, onCollapse }: { state: StudioAgentsState; selectedAgent: StudioAgent | null; agentPath(agentId: string): string; onCollapse(): void }) {
  const { agents, failures, agentsLoading, agentsError, refreshAgents } = state
  const [query, setQuery] = useState('')
  const shownAgents = agents.filter(agent => studioTextMatches(query, studioAgentSearchFields(agent)))
  const shownFailures = failures.filter(failure => studioTextMatches(query, [failure.id]))
  const nothingRead = agents.length === 0 && failures.length === 0
  return (
    <aside aria-label="智能体" className="agent-radar">
      <div className="agent-radar-head">
        <label className="radar-search">
          <SearchIcon />
          <input aria-label="搜索智能体" onChange={event => setQuery(event.target.value)} placeholder={`搜索 ${String(agents.length)} 个智能体`} value={query} />
        </label>
        <button aria-label="刷新智能体" className="icon-action-button" onClick={() => void refreshAgents()} title="刷新智能体" type="button"><RefreshIcon /></button>
        <StudioRailToggle label="收起智能体列表" onToggle={onCollapse} />
      </div>

      {agentsLoading && nothingRead && <div className="empty-surface">载入中…</div>}
      {agentsError !== null && <div className="empty-surface">载入失败：{agentsError}</div>}
      {!agentsLoading && agentsError === null && shownAgents.length + shownFailures.length === 0 && <div className="empty-surface">没有匹配的智能体</div>}

      <div className="agent-radar-list">
        {shownAgents.map(agent => <StudioRailCard active={agent.id === selectedAgent?.id} agent={agent} key={agent.id} to={agentPath(agent.id)} />)}
        {shownFailures.map(failure => <StudioFailedCard failure={failure} key={`failed:${failure.id}`} />)}
      </div>
    </aside>
  )
}

function studioMainClass({ rail, dock }: { rail: 'none' | 'collapsed' | 'open'; dock: 'none' | 'collapsed' | 'open' }): string {
  return [
    'studio-main',
    rail === 'none' ? 'studio-main-no-rail' : rail === 'collapsed' ? 'studio-main-rail-collapsed' : '',
    dock === 'none' ? 'studio-main-no-dock' : dock === 'collapsed' ? 'studio-main-dock-collapsed' : '',
  ].filter(name => name !== '').join(' ')
}

/** The frame every signed-in page renders in. */
export function StudioShell() {
  const { agentId, section, tab: tabSegment } = useParams<{ agentId?: string; section?: string; tab?: string }>()
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const { user, loginRequired } = useStudioAuth()
  const userId = user?.userId ?? ''
  const agentsState = useStudioAgents()
  const zone = useStudioReading(studioApi.timeZone)
  const flywheelGate = useStudioReading(studioApi.flywheelGate)
  const dock = useStudioDock(userId)
  const [railCollapsed, toggleRail] = useStudioRailCollapse('agent-radar')
  const [drawerOpen, setDrawerOpen] = useState(false)

  const { agents, failures, agentsLoading, agentsError, refreshAgents } = agentsState
  const selectedAgent = useMemo(() => agents.find(agent => agent.id === agentId) ?? null, [agents, agentId])
  const activeSection = section ?? DEFAULT_SECTION
  const onAgents = isStudioPathUnder('/agents', pathname)
  const onEvals = isStudioPathUnder('/evals', pathname)
  const onInsight = isStudioPathUnder(STUDIO_INSIGHT_PATH, pathname)
  const onFlywheel = isStudioPathUnder(STUDIO_FLYWHEEL_PATH, pathname)
  const rail = !onAgents && !onEvals && !onInsight && !onFlywheel ? 'none' : railCollapsed ? 'collapsed' : 'open'
  const dockState = !onAgents || !canTestStudioAgents(user?.role) ? 'none' : dock.open ? 'open' : 'collapsed'
  const pathDrawerTab = studioDrawerTabAt(pathname)
  const drawerShown = drawerOpen || pathDrawerTab !== null

  useEffect(() => { if (selectedAgent !== null) keepStudioLastAgentId(userId, selectedAgent.id) }, [selectedAgent, userId])

  const openDock = dockState === 'none' ? null : dock.show
  const timeZone = zone.answer?.timeZone ?? null
  const { reload: readTimeZone } = zone
  const flywheelShown = isStudioFlywheelShown(flywheelGate)
  const shell = useMemo((): StudioShellContextValue => ({
    agents, failures, agentsLoading, agentsError, refreshAgents, selectedAgent, activeSection, openDock, timeZone, timeZoneError: zone.error, readTimeZone, flywheelShown,
  }), [agents, failures, agentsLoading, agentsError, refreshAgents, selectedAgent, activeSection, openDock, timeZone, zone.error, readTimeZone, flywheelShown])
  const mainStyle: StudioMainStyle = { '--decision-dock-width': `${String(dock.width)}px` }

  // Picking another agent keeps the page: the same tab and the same days under 业务洞察 and 飞轮 (not 对话明细's conditions, which name the
  // first agent's capabilities), the datasets under 评测, the same section under 轻舟.
  function railAgentPath(id: string): string {
    if (onFlywheel) return studioFlywheelPath(id, studioFlywheelTabOf(tabSegment, canEditStudioFlywheel(user?.role)), studioFlywheelDaysSearch(search))
    if (onInsight) return studioInsightPath(id, studioInsightTabOf(tabSegment) ?? STUDIO_INSIGHT_TABS[0].id, search)
    return onEvals ? `/evals/${id}/datasets` : `/agents/${id}/${activeSection}`
  }

  function closeDrawer(): void {
    setDrawerOpen(false)
    if (pathDrawerTab !== null) void navigate('/', { replace: true })
  }

  return (
    <StudioChatConversationsProvider key={userId}>
      <div className="studio-shell">
        <StudioTopBar drawerOpen={drawerShown} flywheelShown={flywheelShown === true} openDrawer={() => setDrawerOpen(true)} />
        <div className={studioMainClass({ rail, dock: dockState })} style={mainStyle}>
          {rail === 'collapsed' && (
            <aside aria-label="智能体" className="agent-radar agent-radar-collapsed">
              <StudioCollapsedRail count={agents.length} label="智能体" onExpand={toggleRail} />
            </aside>
          )}
          {rail === 'open' && (
            <StudioAgentRail agentPath={railAgentPath} onCollapse={toggleRail} selectedAgent={selectedAgent} state={agentsState} />
          )}
          <div className="studio-workspace">
            <StudioShellContext.Provider value={shell}><Outlet /></StudioShellContext.Provider>
          </div>
          {dockState !== 'none' && (
            <StudioChatDock agent={selectedAgent} maxWidth={DOCK_WIDTH_BOUNDS.max} minWidth={DOCK_WIDTH_BOUNDS.min} onClose={dock.collapse} onWidthChange={dock.setWidth} visible={dock.open} width={dock.width} />
          )}
          {dockState === 'collapsed' && (
            <button aria-label="打开对话栏" className="studio-dock-rail" onClick={dock.show} ref={dock.railRef} type="button">
              <ChatIcon />
              <span>对话</span>
            </button>
          )}
        </div>
        {drawerShown && <StudioSystemDrawer initialTab={pathDrawerTab ?? 'runtime'} onClose={closeDrawer} showUsers={loginRequired && canManageStudioUsers(user?.role)} />}
      </div>
    </StudioChatConversationsProvider>
  )
}
