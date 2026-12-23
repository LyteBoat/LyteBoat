/**
 * An agent's Sessions: the list (filtered, searched, read 50 at a time) beside
 * the picked session's detail. The section keeps the list's state, so a
 * collapsed list loses nothing. Its URL opens it: `since`, `until`, and `only`
 * set the filter another page links with, and `session` with `turn` (the chat
 * dock's 看过程) picks a session, even one the list does not hold, and scrolls
 * to that turn. A new filter reads the list again and picks its first session.
 * @module @lyteboat/studio-web/client/studio-agent-sessions
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { StudioSessionSummary } from '@lyteboat/contracts/studio'
import { studioApi } from './studio-api-client.ts'
import { useStudioCall } from './studio-call-state.ts'
import { StudioCollapsedRail, useStudioRailCollapse } from './studio-collapsible-rail.tsx'
import { StudioSessionPane, type StudioSessionSelection } from './studio-session-detail.tsx'
import { studioSessionListFilterIn, studioSessionListQuery } from './studio-session-filter-conditions.ts'
import { StudioSessionList, type StudioSessionListModel } from './studio-session-list.tsx'
import { useStudioSessionPager } from './studio-session-pager.ts'
import { toggledStudioSet } from './studio-toggled-set.ts'

const STUDIO_SESSION_PAGE_SIZE = 50
const STUDIO_SESSION_SEARCH_DEBOUNCE_MS = 300
/** The longest search text the server takes. */
const STUDIO_SESSION_SEARCH_MAX = 200

/** The session a link names; null without one. */
function linkedStudioSession(params: URLSearchParams): StudioSessionSelection | null {
  const sessionId = params.get('session')
  if (sessionId === null || sessionId === '') return null
  const linkedTurn = Number(params.get('turn'))
  return { sessionId, ...Number.isInteger(linkedTurn) && linkedTurn > 0 ? { linkedTurn } : {} }
}

/** The list's state: the filter, the search, and the pages of each. */
function useStudioSessionListModel(agentId: string, params: URLSearchParams): StudioSessionListModel {
  const [filter, setFilter] = useState(() => studioSessionListFilterIn(params))
  const [query, setQuery] = useState('')
  const [searchText, setSearchText] = useState('')

  useEffect(() => {
    const handle = window.setTimeout(() => setSearchText(query.trim().slice(0, STUDIO_SESSION_SEARCH_MAX)), STUDIO_SESSION_SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(handle)
  }, [query])

  const conditions = useMemo(() => studioSessionListQuery(filter), [filter])
  const readListPage = useCallback((offset: number) => studioApi.sessions(agentId, { ...conditions, limit: STUDIO_SESSION_PAGE_SIZE, offset }), [agentId, conditions])
  const readSearchPage = useMemo(
    () => searchText === '' ? null : (offset: number) => studioApi.findSessions(agentId, { ...conditions, q: searchText, limit: STUDIO_SESSION_PAGE_SIZE, offset }),
    [agentId, conditions, searchText],
  )
  const list = useStudioSessionPager(readListPage)
  const search = useStudioSessionPager(readSearchPage, { keepWhileReading: true })
  const visible = useMemo(() => list.sessions.filter(session => !filter.anomalyOnly || session.errorCount > 0), [list.sessions, filter.anomalyOnly])
  const [collapsedOwners, setCollapsedOwners] = useState<ReadonlySet<string>>(() => new Set())
  // Rows just read must not hide under an owner folded before they came.
  useEffect(() => setCollapsedOwners(new Set()), [list.sessions])
  const toggleOwner = (key: string): void => setCollapsedOwners(current => toggledStudioSet(current, key))

  return { filter, setFilter, query, setQuery, searchText, list, search, visible, collapsedOwners, toggleOwner }
}

/** The Sessions section of an agent's page. */
export function StudioAgentSessions({ agentId }: { agentId: string }) {
  const [searchParams] = useSearchParams()
  const list = useStudioSessionListModel(agentId, searchParams)
  const traceLink = useStudioCall(useCallback(() => studioApi.traceLink(), []))
  const [collapsed, toggleCollapsed] = useStudioRailCollapse('agent-sessions')
  const [picked, setPicked] = useState(() => linkedStudioSession(searchParams))
  const [rawOpen, setRawOpen] = useState(false)
  const selection: StudioSessionSelection | null = picked ?? list.list.sessions[0] ?? null

  function pick(session: StudioSessionSummary | null): void {
    setPicked(session)
    setRawOpen(false)
  }

  const model: StudioSessionListModel = {
    ...list,
    setFilter: (next) => {
      list.setFilter(next)
      pick(null)
    },
  }

  const error = list.list.error ?? list.search.error
  if (list.list.loading) return <div className="empty-surface">载入中…</div>
  if (error !== null) return <div className="empty-surface">{error}</div>
  return (
    <section className={`workspace-split workspace-sessions ${collapsed ? 'list-collapsed' : ''}`}>
      {collapsed
        ? <StudioCollapsedRail count={list.visible.length} label="会话" onExpand={toggleCollapsed} />
        : <StudioSessionList model={model} onCollapse={toggleCollapsed} onSelect={pick} selectedId={selection?.sessionId} />}
      <div className="workspace-surface split-detail session-detail-panel">
        {selection === null
          ? (
            <>
              <div aria-atomic="true" aria-live="polite" className="sr-only">未选择会话</div>
              <div className="empty-surface">未选择会话</div>
            </>
          )
          : (
            <StudioSessionPane
              agentId={agentId}
              key={selection.sessionId}
              onToggleRaw={() => setRawOpen(current => !current)}
              rawOpen={rawOpen}
              selection={selection}
              traceTemplate={traceLink.answer?.template}
            />
          )}
      </div>
    </section>
  )
}
