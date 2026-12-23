/**
 * The Sessions list's 「筛选」 button with its popover, and the tags of the
 * conditions in force. The popover edits a draft that takes effect on 「应用」;
 * Escape and a click outside drop it.
 * @module @lyteboat/studio-web/client/studio-session-filter-controls
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CloseIcon, FilterIcon } from './studio-icons.tsx'
import {
  activeStudioSessionFilterCount,
  defaultStudioSessionListFilter,
  recentStudioSessionDateRange,
  studioSessionDateRangeError,
  studioSessionTimeScopeLabel,
  type StudioSessionListFilter,
  type StudioSessionTimeScope,
} from './studio-session-filter-conditions.ts'

const STUDIO_SESSION_TIME_SCOPES: readonly { value: StudioSessionTimeScope; label: string }[] = [
  { value: 'recent', label: '近 2 小时' },
  { value: 'all', label: '全部' },
  { value: 'custom', label: '自定义' },
]

type StudioSessionFilterFlag = 'anomalyOnly' | 'erroredOnly' | 'interceptedOnly'

const STUDIO_SESSION_FILTER_FLAGS: readonly { flag: StudioSessionFilterFlag; label: string }[] = [
  { flag: 'anomalyOnly', label: '异常' },
  { flag: 'erroredOnly', label: '出错' },
  { flag: 'interceptedOnly', label: '拦截' },
]

/** A draft and what replaces it. */
interface StudioSessionFilterDraft {
  draft: StudioSessionListFilter
  onDraft(next: StudioSessionListFilter): void
}

function StudioSegmentedOption({ pressed, onClick, children }: { pressed: boolean; onClick(): void; children: ReactNode }) {
  return <button aria-pressed={pressed} className="segmented-option" onClick={onClick} type="button">{children}</button>
}

function StudioSessionTimeGroup({ draft, onDraft }: StudioSessionFilterDraft) {
  const { timeScope, range } = draft
  const error = timeScope === 'custom' ? studioSessionDateRangeError(range) : null
  const pick = (next: StudioSessionTimeScope): void => {
    onDraft({ ...draft, timeScope: next, range: next === 'custom' && timeScope === 'all' ? recentStudioSessionDateRange() : range })
  }
  return (
    <fieldset className="list-filter-group">
      <legend>时间</legend>
      <div className="segmented">
        {STUDIO_SESSION_TIME_SCOPES.map(({ value, label }) => <StudioSegmentedOption key={value} onClick={() => pick(value)} pressed={timeScope === value}>{label}</StudioSegmentedOption>)}
      </div>
      {timeScope === 'custom' && (
        <>
          <div className="list-filter-range">
            <span>开始</span>
            <input aria-label="开始时间" autoComplete="off" inputMode="numeric" onChange={event => onDraft({ ...draft, range: { ...range, since: event.target.value } })} placeholder="YYYY/MM/DD HH:mm" value={range.since} />
            <span>结束</span>
            <input aria-label="结束时间" autoComplete="off" inputMode="numeric" onChange={event => onDraft({ ...draft, range: { ...range, until: event.target.value } })} placeholder="YYYY/MM/DD HH:mm" value={range.until} />
          </div>
          {error !== null && <p className="list-filter-error">{error}</p>}
        </>
      )}
    </fieldset>
  )
}

function StudioSessionFilterGroups({ draft, onDraft }: StudioSessionFilterDraft) {
  return (
    <div className="list-filter-body">
      <StudioSessionTimeGroup draft={draft} onDraft={onDraft} />
      <fieldset className="list-filter-group">
        <legend>只看</legend>
        <div className="list-filter-options">
          {STUDIO_SESSION_FILTER_FLAGS.map(({ flag, label }) => (
            <button aria-pressed={draft[flag]} className="pressable-tag" key={flag} onClick={() => onDraft({ ...draft, [flag]: !draft[flag] })} type="button">{label}</button>
          ))}
        </div>
      </fieldset>
      <fieldset className="list-filter-group">
        <legend>分组</legend>
        <div className="segmented">
          <StudioSegmentedOption onClick={() => onDraft({ ...draft, groupByUser: false })} pressed={!draft.groupByUser}>不分组</StudioSegmentedOption>
          <StudioSegmentedOption onClick={() => onDraft({ ...draft, groupByUser: true })} pressed={draft.groupByUser}>按用户</StudioSegmentedOption>
        </div>
      </fieldset>
    </div>
  )
}

/** The button, and while it is open the popover. */
export function StudioSessionFilterButton({ value, disabled, onApply }: { value: StudioSessionListFilter; disabled: boolean; onApply(next: StudioSessionListFilter): void }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const count = activeStudioSessionFilterCount(value)

  useEffect(() => {
    if (!open) return undefined
    panelRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    function closeOnPointerOutside(event: PointerEvent): void {
      if (event.target instanceof Node && rootRef.current?.contains(event.target) !== true) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnPointerOutside)
    return () => document.removeEventListener('pointerdown', closeOnPointerOutside)
  }, [open])

  function close(): void {
    setOpen(false)
    buttonRef.current?.focus()
  }

  function closeOnEscape(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'Escape') return
    event.preventDefault()
    close()
  }

  function toggle(): void {
    if (!open) setDraft(value)
    setOpen(!open)
  }

  function apply(): void {
    onApply(draft.timeScope === 'recent' ? { ...draft, range: recentStudioSessionDateRange() } : draft)
    close()
  }

  return (
    <div className="list-filter" ref={rootRef}>
      <button aria-controls={open ? panelId : undefined} aria-expanded={open} className={`btn list-filter-button ${count > 0 ? 'list-filter-button-active' : ''}`} disabled={disabled} onClick={toggle} ref={buttonRef} type="button">
        <FilterIcon />
        筛选{count > 0 && ` ${String(count)}`}
      </button>
      {open && (
        <div aria-label="筛选会话" className="list-filter-popover" id={panelId} onKeyDown={closeOnEscape} ref={panelRef} role="dialog">
          <StudioSessionFilterGroups draft={draft} onDraft={setDraft} />
          <div className="list-filter-foot">
            <button className="btn-ghost" onClick={() => setDraft(defaultStudioSessionListFilter())} type="button">清除</button>
            <button className="btn btn-accent" disabled={draft.timeScope === 'custom' && studioSessionDateRangeError(draft.range) !== null} onClick={apply} type="button">应用</button>
          </div>
        </div>
      )}
    </div>
  )
}

/** The line under the search box: the time scope always has a tag, any other condition one while it is in force; the default scope cannot be removed. */
export function StudioSessionFilterTags({ value, disabled, onChange }: { value: StudioSessionListFilter; disabled: boolean; onChange(next: StudioSessionListFilter): void }) {
  const tags: { label: string; without: StudioSessionListFilter | null }[] = [
    { label: studioSessionTimeScopeLabel(value), without: value.timeScope === 'all' ? null : { ...value, timeScope: 'all' } },
    ...STUDIO_SESSION_FILTER_FLAGS.flatMap(({ flag, label }) => value[flag] ? [{ label, without: { ...value, [flag]: false } }] : []),
    ...value.groupByUser ? [{ label: '按用户分组', without: { ...value, groupByUser: false } }] : [],
  ]
  return (
    <div className="list-filter-tags">
      {tags.map(({ label, without }) => (
        <span className={`list-filter-tag ${disabled ? 'disabled' : ''}`} key={label}>
          {label}
          {without !== null && (
            <button aria-label={`去掉「${label}」`} className="list-filter-tag-remove" disabled={disabled} onClick={() => onChange(without)} type="button">
              <CloseIcon />
            </button>
          )}
        </span>
      ))}
    </div>
  )
}
