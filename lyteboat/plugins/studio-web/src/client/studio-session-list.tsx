/**
 * The Sessions list: its heading, the search box and filter, and the rows,
 * newest first, read a page at a time as the list scrolls. While a search is
 * in force the rows are its matches, each with where it matched; grouped, they
 * sit under their owners.
 * @module @lyteboat/studio-web/client/studio-session-list
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { StudioSessionMatch, StudioSessionMatchKind, StudioSessionSummary } from '@lyteboat/contracts/studio'
import { StudioRailToggle } from './studio-collapsible-rail.tsx'
import { ChevronRightIcon, SearchIcon } from './studio-icons.tsx'
import { formatStudioRelativeTime } from './studio-relative-time.ts'
import { activeStudioSessionFilterCount, defaultStudioSessionListFilter, type StudioSessionListFilter } from './studio-session-filter-conditions.ts'
import { StudioSessionFilterButton, StudioSessionFilterTags } from './studio-session-filter-controls.tsx'
import { summarizeStudioSessionText } from './studio-session-format.ts'
import { studioSessionGroupsOf } from './studio-session-groups.ts'
import { StudioSessionOwnerBadge } from './studio-session-owner.tsx'
import type { StudioSessionPager } from './studio-session-pager.ts'
import { toggledStudioSet } from './studio-toggled-set.ts'
import './studio-lyteboat-session.css'

const STUDIO_SESSION_MATCH_LABELS: Record<StudioSessionMatchKind, string> = { question: '问题', trace: 'trace', session: '会话' }

/** What the list shows and what its controls change; the section keeps it, so a collapsed list loses nothing. */
export interface StudioSessionListModel {
  filter: StudioSessionListFilter
  setFilter(next: StudioSessionListFilter): void
  query: string
  setQuery(query: string): void
  /** The search in force, a moment behind `query`; empty while the list shows. */
  searchText: string
  list: StudioSessionPager<StudioSessionSummary>
  search: StudioSessionPager<StudioSessionMatch>
  /** The sessions read so far that 「异常」 lets through. */
  visible: StudioSessionSummary[]
}

interface StudioSessionPicking {
  selectedId: string | undefined
  onSelect(session: StudioSessionSummary): void
}

function StudioSessionBadges({ session }: { session: StudioSessionSummary }) {
  const { errorCount, slowCount, openTurn, seeded, owner } = session
  const interceptedCount = session.rejectedCount + session.abortedCount
  const fromUser = owner === undefined || owner.kind === 'user'
  if (errorCount + slowCount + interceptedCount === 0 && !openTurn && !seeded && fromUser) return null
  return (
    <span className="session-row-badges">
      {errorCount > 0 && <span className="session-badge badge-err">{errorCount} 错误</span>}
      {slowCount > 0 && <span className="session-badge badge-slow">{slowCount} 偏慢</span>}
      {interceptedCount > 0 && <span className="session-badge badge-abort">{interceptedCount} 拦截</span>}
      {openTurn && <span className="session-badge studio-session-badge" title="最后一轮没有结束：还在执行，或进程已经退出">进行中</span>}
      {seeded && <span className="session-badge studio-session-badge" title="会话以导入的历史开头，导入的部分不计数">导入</span>}
      <StudioSessionOwnerBadge owner={owner} />
    </span>
  )
}

function StudioSessionRowMeta({ session }: { session: StudioSessionSummary }) {
  return (
    <span className="session-row-meta">
      <StudioSessionBadges session={session} />
      <span className="session-row-count">{session.messageCount} 条</span>
      <span className="session-row-time">{formatStudioRelativeTime(session.updatedAt)}</span>
    </span>
  )
}

function StudioSessionListRow({ session, selectedId, onSelect }: { session: StudioSessionSummary } & StudioSessionPicking) {
  const title = session.lastUserMessage ?? session.firstMessage ?? (session.messageCount === 0 ? '空会话' : session.sessionId.slice(0, 14))
  return (
    <button aria-label={`会话 ${title}`} className={`session-row ${selectedId === session.sessionId ? 'active' : ''}`} onClick={() => onSelect(session)} type="button">
      <span className="session-row-main">
        <span className="session-row-title" title={title}>{title}</span>
      </span>
      <StudioSessionRowMeta session={session} />
    </button>
  )
}

function StudioSessionMatchRow({ match, selectedId, onSelect }: { match: StudioSessionMatch } & StudioSessionPicking) {
  return (
    <button aria-label={`会话 ${match.firstMessage ?? match.sessionId}`} className={`session-row session-row-search ${selectedId === match.sessionId ? 'active' : ''}`} onClick={() => onSelect(match)} type="button">
      <span className="session-row-main">
        <span className="session-row-title">{match.firstMessage ?? match.sessionId.slice(0, 14)}</span>
        <span className="session-row-sub">
          <span className={`session-badge match-${match.matchKind}`}>{STUDIO_SESSION_MATCH_LABELS[match.matchKind]}</span>
          {match.matchedSnippet !== '' && <span className="session-row-snippet">{summarizeStudioSessionText(match.matchedSnippet, 60)}</span>}
        </span>
      </span>
      <StudioSessionRowMeta session={match} />
    </button>
  )
}

function StudioSessionGroups({ sessions, selectedId, onSelect }: { sessions: StudioSessionSummary[] } & StudioSessionPicking) {
  const [collapsedKeys, setCollapsedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const groups = useMemo(() => studioSessionGroupsOf(sessions), [sessions])

  // Rows just read must not hide in a group collapsed before they came.
  useEffect(() => setCollapsedKeys(new Set()), [sessions])

  return groups.map(({ key, owner, sessions: items }, index) => {
    const collapsed = collapsedKeys.has(key)
    const groupId = `studio-session-group-${String(index)}`
    return (
      <div className="session-cluster" key={key}>
        <div className="session-cluster-head">
          <button aria-controls={groupId} aria-expanded={!collapsed} className={`session-cluster-toggle ${collapsed ? 'collapsed' : ''}`} onClick={() => setCollapsedKeys(current => toggledStudioSet(current, key))} type="button">
            <span className="session-group-title">
              <ChevronRightIcon className="session-group-chevron" />
              <span>{owner?.id ?? key}</span>
              <StudioSessionOwnerBadge owner={owner} />
            </span>
            <span>{items.length}</span>
          </button>
        </div>
        <div className={`session-cluster-items ${collapsed ? 'collapsed' : ''}`} id={groupId}>
          {items.map(session => <StudioSessionListRow key={session.sessionId} onSelect={onSelect} selectedId={selectedId} session={session} />)}
        </div>
      </div>
    )
  })
}

/** The end of the list, which asks for the next page once it scrolls into view. */
function StudioSessionSentinel<T>({ pager: { hasMore, loading, loadingMore, loadMore } }: { pager: StudioSessionPager<T> }) {
  const sentinel = useRef<HTMLDivElement>(null)
  // Re-armed with every new `loadMore`: a fresh observer reports at once, so a page too short to scroll still reads the next.
  useEffect(() => {
    const node = sentinel.current
    if (node === null) return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) loadMore()
    }, { root: null, threshold: 0.1 })
    observer.observe(node)
    return () => observer.disconnect()
  }, [loadMore, hasMore])
  if (!hasMore) return null
  return <div aria-hidden="true" className="session-list-sentinel" ref={sentinel}>{loading || loadingMore ? '载入中…' : ''}</div>
}

function StudioSessionMatches({ model: { search, searchText }, selectedId, onSelect }: { model: StudioSessionListModel } & StudioSessionPicking) {
  const searching = search.loading || search.loadingMore
  return (
    <>
      {search.sessions.map(match => <StudioSessionMatchRow key={match.sessionId} match={match} onSelect={onSelect} selectedId={selectedId} />)}
      {searching && <div className="empty-surface">搜索中…</div>}
      {!searching && search.sessions.length === 0 && <div className="empty-surface">没有匹配「{searchText}」的会话</div>}
      <StudioSessionSentinel pager={search} />
    </>
  )
}

function StudioSessionRows({ model: { list, visible, filter, setFilter }, selectedId, onSelect }: { model: StudioSessionListModel } & StudioSessionPicking) {
  return (
    <>
      {filter.groupByUser
        ? <StudioSessionGroups onSelect={onSelect} selectedId={selectedId} sessions={visible} />
        : visible.map(session => <StudioSessionListRow key={session.sessionId} onSelect={onSelect} selectedId={selectedId} session={session} />)}
      {visible.length === 0 && !list.hasMore && (
        <div className="empty-surface session-empty-window">
          <p>没有符合筛选条件的会话</p>
          {activeStudioSessionFilterCount(filter) > 0 && <button className="action-button" onClick={() => setFilter(defaultStudioSessionListFilter())} type="button">清除筛选</button>}
        </div>
      )}
      <StudioSessionSentinel pager={list} />
    </>
  )
}

/** The list beside the detail. */
export function StudioSessionList({ model, selectedId, onSelect, onCollapse }: { model: StudioSessionListModel; onCollapse(): void } & StudioSessionPicking) {
  const { filter, setFilter, query, setQuery, searchText, search, visible } = model
  const searching = searchText !== ''
  return (
    <div className="workspace-surface split-list">
      <div className="surface-heading">
        <span>会话</span>
        <span className="surface-heading-trail">
          <span>{searching ? `匹配 ${String(search.sessions.length)}${search.hasMore ? '+' : ''}` : String(visible.length)}</span>
          <StudioRailToggle label="收起会话列表" onToggle={onCollapse} />
        </span>
      </div>
      <div className="filter-bar session-search-row">
        <label className="search">
          <SearchIcon />
          <input aria-label="搜索会话" onChange={event => setQuery(event.target.value)} placeholder="搜索问题、会话 ID、trace ID" value={query} />
        </label>
        <StudioSessionFilterButton disabled={searching} onApply={setFilter} value={filter} />
      </div>
      <StudioSessionFilterTags disabled={searching} onChange={setFilter} value={filter} />
      <div aria-label="会话列表" className="session-nav-list" role="list">
        {searching
          ? <StudioSessionMatches model={model} onSelect={onSelect} selectedId={selectedId} />
          : <StudioSessionRows model={model} onSelect={onSelect} selectedId={selectedId} />}
      </div>
    </div>
  )
}
