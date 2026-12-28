/**
 * The date control: the arrows move to the neighbouring run of days of the
 * same length, up to today; the middle opens a popover that picks a single
 * day, a range, or a usual one. A page whose data is not there every day can
 * name the latest day that has some and say which days of a month do.
 * @module @lyteboat/studio-web/client/studio-date-range
 */

import { useEffect, useRef, useState } from 'react'
import { studioDayRangeText, studioMonthCells, studioRecentDays, studioShiftDay, studioShiftMonth, studioSpanDays, type StudioDayRange } from './studio-days.ts'

type StudioDateMode = 'single' | 'range'

const DATE_MODES: readonly { id: StudioDateMode; label: string }[] = [{ id: 'single', label: '单日' }, { id: 'range', label: '区间' }]
const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']

interface StudioDatePopoverProps {
  range: StudioDayRange
  today: string
  /** The latest day that has data; given one, the usual days start with 「最新有数」. */
  latestDay?: string | null | undefined
  /** Reads the days of a month (`YYYY-MM`) that have data; given, the calendar marks them, and marks none when the reading fails. Memoized. */
  loadMarkedDays?: ((month: string) => Promise<string[]>) | undefined
  onSelect(range: StudioDayRange): void
}

function studioQuickDays(today: string, latestDay: string | null): { label: string; range: StudioDayRange }[] {
  const yesterday = studioShiftDay(today, -1)
  return [
    ...latestDay === null ? [] : [{ label: '最新有数', range: { fromDay: latestDay, toDay: latestDay } }],
    { label: '今天', range: { fromDay: today, toDay: today } },
    { label: '昨天', range: { fromDay: yesterday, toDay: yesterday } },
    ...[7, 14, 30].map(count => ({ label: `近 ${String(count)} 天`, range: studioRecentDays(today, count) })),
  ]
}

function StudioDateMonth({ range, today, rangeStart, loadMarkedDays, onPick }: Pick<StudioDatePopoverProps, 'range' | 'today' | 'loadMarkedDays'> & { rangeStart: string | null; onPick(day: string): void }) {
  const [month, setMonth] = useState(range.toDay.slice(0, 7))
  const [markedDays, setMarkedDays] = useState<string[]>([])

  useEffect(() => {
    if (loadMarkedDays === undefined) return undefined
    let cancelled = false
    // The marks are a hint: a month that cannot be read shows none, and every day stays pickable.
    loadMarkedDays(month).then((days) => { if (!cancelled) setMarkedDays(days) }, () => undefined)
    return () => { cancelled = true }
  }, [loadMarkedDays, month])

  function selectionClass(day: string): string {
    if (rangeStart !== null) return day === rangeStart ? 'on' : ''
    if (day === range.fromDay || day === range.toDay) return 'on'
    return day > range.fromDay && day < range.toDay ? 'in-range' : ''
  }

  function dayClass(day: string): string {
    return markedDays.includes(day) ? `has ${selectionClass(day)}`.trimEnd() : selectionClass(day)
  }

  return (
    <>
      <div className="date-range-month">
        <button aria-label="上个月" onClick={() => setMonth(studioShiftMonth(month, -1))} type="button">‹</button>
        <b>{month}</b>
        <button aria-label="下个月" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(studioShiftMonth(month, 1))} type="button">›</button>
      </div>
      <div className={loadMarkedDays === undefined ? 'date-range-days' : 'date-range-days marked'}>
        {WEEKDAY_LABELS.map(label => <em key={label}>{label}</em>)}
        {studioMonthCells(month).map((day, index) => day === null
          ? <span key={`lead-${String(index)}`} />
          : <button className={dayClass(day)} disabled={day > today} key={day} onClick={() => onPick(day)} type="button">{Number(day.slice(8))}</button>)}
      </div>
    </>
  )
}

function StudioDatePopover({ range, today, latestDay = null, loadMarkedDays, onSelect }: StudioDatePopoverProps) {
  const [mode, setMode] = useState<StudioDateMode>(range.fromDay === range.toDay ? 'single' : 'range')
  const [rangeStart, setRangeStart] = useState<string | null>(null)

  function pickMode(next: StudioDateMode): void {
    setMode(next)
    setRangeStart(null)
  }

  function pickDay(day: string): void {
    if (mode === 'single') onSelect({ fromDay: day, toDay: day })
    else if (rangeStart === null) setRangeStart(day)
    else onSelect(rangeStart < day ? { fromDay: rangeStart, toDay: day } : { fromDay: day, toDay: rangeStart })
  }

  return (
    <div aria-label="选择日期" className="date-range-popover" role="dialog">
      <div aria-label="日期范围" className="segmented" role="group">
        {DATE_MODES.map(option => (
          <button aria-pressed={option.id === mode} className="segmented-option" key={option.id} onClick={() => pickMode(option.id)} type="button">{option.label}</button>
        ))}
      </div>
      <div className="date-range-picks">
        {studioQuickDays(today, latestDay).map(pick => (
          <button
            aria-pressed={pick.range.fromDay === range.fromDay && pick.range.toDay === range.toDay}
            className="pressable-tag"
            key={pick.label}
            onClick={() => onSelect(pick.range)}
            type="button"
          >
            {pick.label}
          </button>
        ))}
      </div>
      <StudioDateMonth loadMarkedDays={loadMarkedDays} onPick={pickDay} range={range} rangeStart={rangeStart} today={today} />
    </div>
  )
}

/** The control; `barClassName` recolors only the bar (on a deep-blue surface), the popover keeps the page's theme. */
export function StudioDateRange({ range, today, latestDay, loadMarkedDays, onSelect, barClassName = '' }: StudioDatePopoverProps & { barClassName?: string }) {
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const span = studioSpanDays(range)

  useEffect(() => {
    if (!open) return undefined
    function closeOutside(event: PointerEvent): void {
      if (event.target instanceof Node && anchorRef.current?.contains(event.target) !== true) setOpen(false)
    }
    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  const moveBy = (days: number): void => onSelect({ fromDay: studioShiftDay(range.fromDay, days), toDay: studioShiftDay(range.toDay, days) })
  function select(next: StudioDayRange): void {
    setOpen(false)
    onSelect(next)
  }

  return (
    <div className="date-range" ref={anchorRef}>
      <div className={`date-range-bar ${barClassName}`}>
        <button aria-label="前一段" className="arrow" onClick={() => moveBy(-span)} type="button">‹</button>
        <button aria-expanded={open} aria-haspopup="dialog" className="mid" onClick={() => setOpen(current => !current)} ref={buttonRef} type="button">{studioDayRangeText(range)}</button>
        <button aria-label="后一段" className="arrow" disabled={studioShiftDay(range.toDay, span) > today} onClick={() => moveBy(span)} type="button">›</button>
      </div>
      {open && <StudioDatePopover latestDay={latestDay} loadMarkedDays={loadMarkedDays} onSelect={select} range={range} today={today} />}
    </div>
  )
}
