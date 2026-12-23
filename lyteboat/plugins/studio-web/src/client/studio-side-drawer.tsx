/**
 * The right-side drawer, the one container for secondary content (the system
 * settings, a session's facts, a raw record). The page stays in place under a
 * scrim, the drawer is in position as soon as it opens, and Escape, a click on
 * the scrim, or the close button closes it.
 * @module @lyteboat/studio-web/client/studio-side-drawer
 */

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon } from './studio-icons.tsx'

/** The width tiers: a form, a list, a wide table or detail. */
type StudioSideDrawerWidth = 520 | 640 | 880

interface StudioSideDrawerProps {
  title: string
  /** Grey text right after the title: a count, an id. */
  subtitle?: ReactNode
  width?: StudioSideDrawerWidth
  onClose(): void
  /** Returns to the drawer's previous content; shows a back button. */
  onBack?: () => void
  /** The back button's text (`‹ 样本`); without it the button is an icon. */
  backLabel?: string
  /** Secondary buttons left of the close button. */
  headerActions?: ReactNode
  /** The tab row right under the header, a {@link StudioSideDrawerTabs}. */
  tabs?: ReactNode
  footer?: ReactNode
  children: ReactNode
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** While a drawer is open: the page is inert, the title has focus, and Escape closes; focus goes back to the opener after. */
function useStudioDrawerFocus(onClose: () => void) {
  const titleRef = useRef<HTMLHeadingElement>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const appRoot = document.getElementById('root')
    appRoot?.setAttribute('inert', '')
    titleRef.current?.focus()

    function closeOnEscape(event: globalThis.KeyboardEvent): void {
      if (event.key === 'Escape') onCloseRef.current()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('keydown', closeOnEscape)
      appRoot?.removeAttribute('inert')
      opener?.focus()
    }
  }, [])

  return titleRef
}

function StudioSideDrawerBack({ onBack, label }: { onBack(): void; label: string | undefined }) {
  if (label !== undefined) return <button className="side-drawer-back-link" onClick={onBack} type="button">‹ {label}</button>
  return (
    <button aria-label="返回" className="side-drawer-icon-button" onClick={onBack} type="button">
      <svg aria-hidden="true" viewBox="0 0 16 16">
        <path d="M10 3.5L5.5 8l4.5 4.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" />
      </svg>
    </button>
  )
}

/** The drawer, rendered on `<body>` so the inert page under it does not take it along. */
export function StudioSideDrawer({ title, subtitle, width = 520, onClose, onBack, backLabel, headerActions, tabs, footer, children }: StudioSideDrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const titleRef = useStudioDrawerFocus(onClose)
  const hasSubtitle = subtitle !== undefined && subtitle !== null

  function keepTabInside(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'Tab' || panelRef.current === null) return
    const stops = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(element => element.offsetParent !== null)
    const active = document.activeElement
    if (event.shiftKey && (active === stops[0] || active === titleRef.current)) {
      event.preventDefault()
      stops.at(-1)?.focus()
    } else if (!event.shiftKey && active === stops.at(-1)) {
      event.preventDefault()
      stops[0]?.focus()
    }
  }

  return createPortal(
    <div className="side-drawer-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div aria-label={title} aria-modal="true" className="side-drawer" onKeyDown={keepTabInside} ref={panelRef} role="dialog" style={{ width }}>
        <div className={`side-drawer-head ${tabs === undefined ? 'side-drawer-head-ruled' : ''}`}>
          {onBack !== undefined && <StudioSideDrawerBack label={backLabel} onBack={onBack} />}
          <h2 className={`side-drawer-title ${hasSubtitle ? 'side-drawer-title-with-subtitle' : ''}`} ref={titleRef} tabIndex={-1}>{title}</h2>
          {hasSubtitle && <span className="side-drawer-subtitle">{subtitle}</span>}
          {headerActions}
          <button aria-label="关闭" className="side-drawer-icon-button" onClick={onClose} type="button"><CloseIcon /></button>
        </div>
        {tabs}
        {/* A tab stop of its own, so the keyboard can scroll it and the Tab trap counts it; browsers otherwise focus a scroller without telling us. */}
        <div className="side-drawer-body" tabIndex={0}>{children}</div>
        {footer !== undefined && <div className="side-drawer-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/** One tab of a drawer; `count` shows after the label. */
interface StudioSideDrawerTab<T extends string> {
  id: T
  label: string
  count?: number | undefined
}

/**
 * A drawer's tab row; the left and right arrow keys move between the tabs. The
 * panel of tab `x` carries `id="side-drawer-panel-x"` and `aria-labelledby="side-drawer-tab-x"`.
 */
export function StudioSideDrawerTabs<T extends string>({ label, tabs, active, onChange }: { label: string; tabs: readonly StudioSideDrawerTab<T>[]; active: T; onChange(id: T): void }) {
  const rowRef = useRef<HTMLDivElement>(null)

  function moveByArrow(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const step = event.key === 'ArrowRight' ? 1 : -1
    const next = tabs[(tabs.findIndex(tab => tab.id === active) + step + tabs.length) % tabs.length]
    if (next === undefined) return
    onChange(next.id)
    rowRef.current?.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus()
  }

  return (
    <div aria-label={label} className="side-drawer-tabs" onKeyDown={moveByArrow} ref={rowRef} role="tablist">
      {tabs.map((tab) => {
        const selected = tab.id === active
        return (
          <button
            aria-controls={`side-drawer-panel-${tab.id}`}
            aria-selected={selected}
            className="side-drawer-tab"
            data-tab={tab.id}
            id={`side-drawer-tab-${tab.id}`}
            key={tab.id}
            onClick={() => onChange(tab.id)}
            role="tab"
            tabIndex={selected ? 0 : -1}
            type="button"
          >
            {tab.label}
            {tab.count !== undefined && <span className="side-drawer-tab-count">{tab.count}</span>}
          </button>
        )
      })}
    </div>
  )
}
