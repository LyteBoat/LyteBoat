/**
 * The centered modal, the one container for confirmations and short forms.
 * Escape and a click on the scrim close it; focus moves in when it opens and
 * back to the opener when it closes. It renders in place: a modal asked for
 * from inside a drawer belongs to the drawer's tree on `<body>`, not to the
 * inert page.
 * @module @lyteboat/studio-web/client/studio-modal
 */

import { useEffect, useId, useRef, type ReactNode } from 'react'

const FOCUSABLE = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

function keepTabInModal(event: KeyboardEvent, panel: HTMLElement): void {
  const stops = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)]
  const [first] = stops
  const last = stops.at(-1)
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first?.focus()
  }
}

function useStudioModalFocus(onClose: () => void) {
  const panelRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const panel = panelRef.current
    const firstField = panel?.querySelector<HTMLElement>('.studio-modal-body :is(input, select, textarea):not([disabled])')
    const lastButton = panel?.querySelector<HTMLElement>('.studio-modal-foot button:last-child:not([disabled])')
    const entry = firstField ?? lastButton ?? panel
    entry?.focus()

    function holdKeys(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        // Captured and stopped here, so a drawer under the modal stays open.
        event.stopPropagation()
        onCloseRef.current()
      } else if (event.key === 'Tab' && panel !== null) keepTabInModal(event, panel)
    }
    document.addEventListener('keydown', holdKeys, true)
    return () => {
      document.removeEventListener('keydown', holdKeys, true)
      opener?.focus()
    }
  }, [])

  return panelRef
}

/**
 * @param width - the panel's width; confirmations use the default.
 * @param footer - the buttons, secondary first: they line up at the right, the primary last.
 * @param alert - whether it confirms an action that cannot be undone, read out as an alert.
 */
export function StudioModal({ title, onClose, width = 420, footer, alert = false, children }: {
  title: ReactNode
  onClose(): void
  width?: number
  footer?: ReactNode
  alert?: boolean
  children?: ReactNode
}) {
  const titleId = useId()
  const panelRef = useStudioModalFocus(onClose)
  return (
    <div className="studio-modal-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div aria-labelledby={titleId} aria-modal="true" className="studio-modal" ref={panelRef} role={alert ? 'alertdialog' : 'dialog'} style={{ width }} tabIndex={-1}>
        <h2 className="studio-modal-title" id={titleId}>{title}</h2>
        {children !== undefined && children !== null && children !== false && <div className="studio-modal-body">{children}</div>}
        {footer !== undefined && <div className="studio-modal-foot">{footer}</div>}
      </div>
    </div>
  )
}
