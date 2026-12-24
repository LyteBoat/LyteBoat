/**
 * A popover menu's opening and keyboard: the arrow keys walk its items,
 * Escape and a click outside close it, and focus goes back to the button that
 * opened it. The menu itself is `.popover-menu` with `.popover-menu-item`s.
 * @module @lyteboat/studio-web/client/studio-popover-menu
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'

/** The state of one menu, and the refs and handlers its parts take. */
export function useStudioPopoverMenu() {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const menuId = useId()

  useEffect(() => {
    if (!open) return undefined
    itemRefs.current.find(item => item !== null && !item.disabled)?.focus()

    function closeOutside(event: PointerEvent): void {
      if (event.target instanceof Node && rootRef.current?.contains(event.target) !== true) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [open])

  function close(): void {
    setOpen(false)
    buttonRef.current?.focus()
  }

  function moveFocus(step: 1 | -1): void {
    const enabled = itemRefs.current.filter((item): item is HTMLButtonElement => item !== null && !item.disabled)
    const current = enabled.findIndex(item => item === document.activeElement)
    enabled[(current + step + enabled.length) % enabled.length]?.focus()
  }

  function onMenuKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === 'Tab') setOpen(false)
    if (event.key !== 'Escape' && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (event.key === 'Escape') close()
    else moveFocus(event.key === 'ArrowDown' ? 1 : -1)
  }

  function onButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key !== 'ArrowDown' || open) return
    event.preventDefault()
    setOpen(true)
  }

  return {
    open,
    toggle: () => setOpen(current => !current),
    close,
    rootRef,
    buttonRef,
    menuId,
    /** The ref of the item at `index`. */
    itemRef: (index: number) => (element: HTMLButtonElement | null) => { itemRefs.current[index] = element },
    onMenuKeyDown,
    onButtonKeyDown,
  }
}
