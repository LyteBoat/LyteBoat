/**
 * 对话明细, the 飞轮 page's first tab: the judged turns of the page's days that
 * match the conditions in the URL, for every role. The conditions are the
 * URL's, so a 「明细」 link on another page is a URL; the selects, the tags,
 * and the search box only rewrite it. An editor picks turns and starts a deep
 * review of them.
 * @module @lyteboat/studio-web/client/studio-flywheel-turns-tab
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { FlywheelTurnFilter } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelTurnList, StudioFlywheelTurnRow } from '@lyteboat/contracts/studio-flywheel'
import { studioApi, studioErrorCode, studioErrorMessage, studioErrorReason } from './studio-api-client.ts'
import { useStudioAlert } from './studio-confirm-dialog.tsx'
import { studioFlywheelShortId } from './studio-flywheel-labels.ts'
import { STUDIO_FLYWHEEL_REVIEW_START_FAILED_TITLE, studioFlywheelReviewStartErrorText } from './studio-flywheel-review-start-copy.ts'
import { isStudioFlywheelScoreLow, studioScoringTotalText } from './studio-flywheel-scoring.ts'
import {
  STUDIO_FLYWHEEL_QUALITY_OPTIONS, STUDIO_FLYWHEEL_REVIEW_OPTIONS, STUDIO_FLYWHEEL_SIGNAL_OPTIONS, studioFlywheelAnomalyOptions, studioFlywheelCapabilityOptions,
  studioFlywheelTurnFilterChoice, studioFlywheelTurnFilterOf, studioFlywheelTurnFilterParams, studioFlywheelTurnFilterPicked, studioFlywheelTurnFilterTags,
  studioFlywheelTurnFilterWithout, type StudioFlywheelTurnFilterOption,
} from './studio-flywheel-turn-filters.ts'
import { studioFlywheelTurnBadges, studioFlywheelTurnCountText, studioFlywheelTurnReviewBadge } from './studio-flywheel-turn-rows.ts'
import type { StudioFlywheelWorkspace } from './studio-flywheel-workspace.ts'
import { SearchIcon } from './studio-icons.tsx'
import { StudioInsightLoadError, StudioInsightSectionHead } from './studio-insight-primitives.tsx'
import { useStudioInsightReading } from './studio-insight-reading.ts'
import { toggledStudioSet } from './studio-toggled-set.ts'

const SEARCH_DEBOUNCE_MS = 300

/** The pages read after the first, kept only while the first page they follow is the one on screen. */
interface StudioFlywheelMoreTurns {
  after: StudioFlywheelTurnList
  rows: StudioFlywheelTurnRow[]
  nextOffset: number | null
}

function StudioFlywheelTurnFilterSelect({ label, options, filter, onPick }: {
  label: string
  options: readonly StudioFlywheelTurnFilterOption[]
  filter: FlywheelTurnFilter
  onPick(options: readonly StudioFlywheelTurnFilterOption[], option: StudioFlywheelTurnFilterOption | null): void
}) {
  return (
    <select
      aria-label={label}
      className="flywheel-select"
      onChange={event => onPick(options, options.find(option => option.id === event.target.value) ?? null)}
      value={studioFlywheelTurnFilterChoice(filter, options)?.id ?? ''}
    >
      <option value="">{label}</option>
      {options.map(option => <option key={option.id} value={option.id}>{label}：{option.label}</option>)}
    </select>
  )
}

function StudioFlywheelTurnReviewCell({ row }: { row: StudioFlywheelTurnRow }) {
  const badge = studioFlywheelTurnReviewBadge(row.review)
  if (badge === null) return <span className="flywheel-sub">—</span>
  return <span className={`badge ${badge.tone} flywheel-badge-plain`}>{badge.label}</span>
}

function StudioFlywheelTurnRowView({ row, selectable, selected, onToggle, onOpen }: { row: StudioFlywheelTurnRow; selectable: boolean; selected: boolean; onToggle(): void; onOpen(): void }) {
  const badges = studioFlywheelTurnBadges(row.flags)
  const scoreClass = row.score === null ? 'flywheel-sub' : isStudioFlywheelScoreLow(row.score) ? 'flywheel-err-text' : undefined
  return (
    <tr className={`two ${selected ? 'selected' : ''}`}>
      <td>{selectable && <label className="flywheel-check"><input aria-label="选中" checked={selected} onChange={onToggle} type="checkbox" /></label>}</td>
      <td className="flywheel-cell-clip">
        <span className="flywheel-cell-name" title={row.question ?? undefined}>{row.question === null || row.question === '' ? '—' : row.question}</span>
        <span className="flywheel-cell-id">{studioFlywheelShortId(row.sessionId)} · 第 {row.turn} 轮</span>
      </td>
      <td>{row.capabilityId === null ? <span className="flywheel-sub">—</span> : row.capabilityName ?? row.capabilityId}</td>
      <td className="num"><span className={scoreClass}>{studioScoringTotalText(row.score)}</span></td>
      <td style={{ paddingLeft: 24 }}>
        <span className="flywheel-signals">
          {badges.length === 0 && <span className="flywheel-sub">—</span>}
          {badges.map(badge => <span className={`badge ${badge.tone} flywheel-badge-plain`} key={badge.key}>{badge.label}</span>)}
        </span>
      </td>
      <td><StudioFlywheelTurnReviewCell row={row} /></td>
      <td className="act"><button className="flywheel-link" onClick={onOpen} type="button">详情</button></td>
    </tr>
  )
}

/**
 * The search box's text and the URL's `search` kept in step: what is typed reaches the URL once the typing pauses, and a `search` the URL
 * gets from elsewhere (a link, the back button) shows in the box.
 */
function useStudioFlywheelTurnSearch(search: string, writeSearch: (search: string) => void): [string, (text: string) => void] {
  const [text, setText] = useState(search)
  // What this box last put into the URL: a change of the URL that is not it came from elsewhere.
  const written = useRef(search)

  useEffect(() => {
    if (search === written.current) return
    written.current = search
    setText(search)
  }, [search])

  useEffect(() => {
    const typed = text.trim()
    if (typed === written.current) return undefined
    const timer = window.setTimeout(() => {
      written.current = typed
      writeSearch(typed)
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [text, writeSearch])

  return [text, setText]
}

/** The tab's content. */
export function StudioFlywheelTurnsTab({ workspace }: { workspace: StudioFlywheelWorkspace }) {
  const { agentId, editable, alignment, range: { fromDay, toDay }, openDrawer, onReviewCreated, reloadWorkspace } = workspace
  const alert = useStudioAlert()
  const [searchParams, setSearchParams] = useSearchParams()
  // The Studio refuses a viewer's `review` condition, so a URL an editor shared lists a viewer the turns without it.
  const filter = useMemo(() => {
    const asked = studioFlywheelTurnFilterOf(searchParams)
    return editable ? asked : studioFlywheelTurnFilterWithout(asked, ['review'])
  }, [searchParams, editable])
  const [more, setMore] = useState<StudioFlywheelMoreTurns | null>(null)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [launching, setLaunching] = useState(false)

  const reading = useStudioInsightReading(useCallback(() => studioApi.flywheelTurns(agentId, { fromDay, toDay }, filter), [agentId, fromDay, toDay, filter]), workspace.refreshKey)
  const firstPage = reading.answer
  const { reload } = reading

  useEffect(() => {
    setSelected(new Set())
    setMoreError(null)
  }, [firstPage])

  const applyFilter = useCallback((next: FlywheelTurnFilter) => {
    setSearchParams(current => studioFlywheelTurnFilterParams(current, next), { replace: true })
  }, [setSearchParams])
  const writeSearch = useCallback((search: string) => {
    setSearchParams(current => studioFlywheelTurnFilterParams(current, { ...studioFlywheelTurnFilterWithout(studioFlywheelTurnFilterOf(current), ['search']), ...search === '' ? {} : { search } }), { replace: true })
  }, [setSearchParams])
  const [searchText, setSearchText] = useStudioFlywheelTurnSearch(filter.search ?? '', writeSearch)

  const followed = more !== null && more.after === firstPage ? more : null
  const rows = firstPage === null ? [] : [...firstPage.rows, ...followed?.rows ?? []]
  const nextOffset = followed === null ? firstPage?.nextOffset ?? null : followed.nextOffset
  const allSelected = rows.length > 0 && rows.every(row => selected.has(row.evaluationId))
  const capabilityOptions = studioFlywheelCapabilityOptions(alignment)
  const anomalyOptions = studioFlywheelAnomalyOptions(alignment, filter)
  const tags = studioFlywheelTurnFilterTags(filter, alignment)

  function pick(options: readonly StudioFlywheelTurnFilterOption[], option: StudioFlywheelTurnFilterOption | null): void {
    applyFilter(studioFlywheelTurnFilterPicked(filter, options, option))
  }

  async function loadMore(): Promise<void> {
    if (firstPage === null || nextOffset === null) return
    setLoadingMore(true)
    try {
      const page = await studioApi.flywheelTurns(agentId, { fromDay, toDay }, filter, nextOffset)
      setMore({ after: firstPage, rows: [...followed?.rows ?? [], ...page.rows], nextOffset: page.nextOffset })
      setMoreError(null)
    } catch (error: unknown) {
      setMoreError(studioErrorMessage(error))
    } finally {
      setLoadingMore(false)
    }
  }

  async function startReview(): Promise<void> {
    const turns = rows.filter(row => selected.has(row.evaluationId)).map(({ sessionId, turn }) => ({ sessionId, turn }))
    if (turns.length === 0) return
    setLaunching(true)
    try {
      const { reviewId } = await studioApi.createFlywheelReview({ agentId, turns })
      onReviewCreated(reviewId)
    } catch (error: unknown) {
      await alert({ title: STUDIO_FLYWHEEL_REVIEW_START_FAILED_TITLE, message: studioFlywheelReviewStartErrorText(studioErrorCode(error), studioErrorMessage(error), studioErrorReason(error)), tone: 'danger' })
      // Refused because nothing would do the work: the head's badge may still show the state the page was opened in.
      if (studioErrorCode(error) === 'precondition_failed') reloadWorkspace()
    } finally {
      setLaunching(false)
    }
  }

  const loadError = reading.error ?? moreError
  // The Studio refuses a review of more turns than the deployment allows; the button says so before the request does.
  const reviewMaxTurns = workspace.status.reviewMaxTurns
  const tooMany = selected.size > reviewMaxTurns
  return (
    <section className="flywheel-section">
      <StudioInsightSectionHead count={studioFlywheelTurnCountText(firstPage)} title="对话明细">
        {editable && (
          <button className="btn" disabled={selected.size === 0 || tooMany || launching} onClick={() => void startReview()} title={tooMany ? `一次最多评审 ${String(reviewMaxTurns)} 轮` : undefined} type="button">
            深度评审（已选 {selected.size}）
          </button>
        )}
      </StudioInsightSectionHead>
      <div className="flywheel-filter">
        <label className="flywheel-search">
          <SearchIcon />
          <input aria-label="搜索问题" className="flywheel-input" onChange={event => setSearchText(event.target.value)} placeholder="搜索问题" type="search" value={searchText} />
        </label>
        <StudioFlywheelTurnFilterSelect filter={filter} label="能力" onPick={pick} options={capabilityOptions} />
        <StudioFlywheelTurnFilterSelect filter={filter} label="得分" onPick={pick} options={STUDIO_FLYWHEEL_QUALITY_OPTIONS} />
        <StudioFlywheelTurnFilterSelect filter={filter} label="标签" onPick={pick} options={STUDIO_FLYWHEEL_SIGNAL_OPTIONS} />
        <StudioFlywheelTurnFilterSelect filter={filter} label="异常" onPick={pick} options={anomalyOptions} />
        {editable && <StudioFlywheelTurnFilterSelect filter={filter} label="深度评审" onPick={pick} options={STUDIO_FLYWHEEL_REVIEW_OPTIONS} />}
      </div>
      {tags.length > 0 && (
        <div className="flywheel-conds">
          {tags.map(tag => (
            <span className="flywheel-cond" key={tag.label}>
              {tag.label}
              <button aria-label={`去掉 ${tag.label}`} onClick={() => applyFilter(studioFlywheelTurnFilterWithout(filter, tag.keys))} type="button">×</button>
            </span>
          ))}
          <button className="flywheel-link" onClick={() => applyFilter(filter.search === undefined ? {} : { search: filter.search })} type="button">清空</button>
        </div>
      )}
      {loadError !== null && <StudioInsightLoadError error={loadError} onRetry={() => void (reading.error === null ? loadMore() : reload())} />}
      <table className="flywheel-table">
        <thead>
          <tr>
            <th className="flywheel-check-cell">
              {editable && (
                <label className="flywheel-check">
                  <input aria-label="全选" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map(row => row.evaluationId)))} type="checkbox" />
                </label>
              )}
            </th>
            <th>问题</th>
            <th style={{ width: 136 }}>能力</th>
            <th className="num" style={{ width: 56 }}>自动评分</th>
            <th style={{ paddingLeft: 24, width: 200 }}>标签</th>
            <th style={{ width: 96 }}>深度评审</th>
            <th aria-label="操作" style={{ width: 40 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <StudioFlywheelTurnRowView
              key={row.evaluationId}
              onOpen={() => openDrawer({ kind: 'turn', target: { sessionId: row.sessionId, turn: row.turn } })}
              onToggle={() => setSelected(current => toggledStudioSet(current, row.evaluationId))}
              row={row}
              selectable={editable}
              selected={selected.has(row.evaluationId)}
            />
          ))}
        </tbody>
      </table>
      {firstPage !== null && rows.length === 0 && <div className="flywheel-empty">当前筛选下没有对话</div>}
      {nextOffset !== null && (
        <div className="flywheel-more">
          <button className="flywheel-link" disabled={loadingMore} onClick={() => void loadMore()} type="button">载入更多</button>
        </div>
      )}
    </section>
  )
}
