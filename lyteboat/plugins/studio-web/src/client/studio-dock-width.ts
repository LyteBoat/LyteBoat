/**
 * The dock's width: {@link useStudioDockWidth} keeps it per user in this
 * browser, {@link useStudioDockResize} changes it by dragging the dock's left
 * edge.
 * @module @lyteboat/studio-web/client/studio-dock-width
 */

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { keepStudioStorage, readStudioStorage } from './studio-browser-storage.ts'

/** The narrowest and the widest a dock gets, in CSS pixels. */
export interface StudioDockWidthBounds {
  min: number
  max: number
}

function clampedStudioDockWidth(width: number, { min, max }: StudioDockWidthBounds): number {
  return Math.min(max, Math.max(min, Math.round(width)))
}

/**
 * @param storageKey - where the width is kept; it names the user.
 * @param initial - the width before any drag, and when the kept one is out of `bounds`.
 * @param bounds - memoize it, or keep it a constant.
 * @returns the width, and the setter that keeps it within `bounds` and in this browser.
 */
export function useStudioDockWidth(storageKey: string, initial: number, bounds: StudioDockWidthBounds): [number, (width: number) => void] {
  const [preference, setPreference] = useState<{ storageKey: string; width: number } | null>(null)
  const stored = Number(readStudioStorage(storageKey))
  const width = preference?.storageKey === storageKey
    ? preference.width
    : stored >= bounds.min && stored <= bounds.max ? stored : initial
  const resize = useCallback((next: number) => {
    const clamped = clampedStudioDockWidth(next, bounds)
    setPreference({ storageKey, width: clamped })
    keepStudioStorage(storageKey, String(clamped))
  }, [storageKey, bounds])
  return [width, resize]
}

/**
 * The drag of the dock's left edge.
 * @returns whether a drag is on, and what the handle's `onPointerDown` calls.
 */
export function useStudioDockResize({ width, minWidth, maxWidth, onWidthChange }: {
  width: number
  minWidth: number
  maxWidth: number
  onWidthChange(width: number): void
}): { resizing: boolean; startResize(event: ReactPointerEvent<HTMLButtonElement>): void } {
  const [resizing, setResizing] = useState(false)
  const start = useRef<{ width: number; x: number } | null>(null)

  useEffect(() => {
    if (!resizing) return undefined
    const move = (event: PointerEvent): void => {
      if (start.current === null) return
      onWidthChange(clampedStudioDockWidth(start.current.width + start.current.x - event.clientX, { min: minWidth, max: maxWidth }))
    }
    const stop = (): void => {
      start.current = null
      setResizing(false)
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      document.body.style.removeProperty('cursor')
      document.body.style.removeProperty('user-select')
    }
  }, [resizing, minWidth, maxWidth, onWidthChange])

  const startResize = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return
    start.current = { width, x: event.clientX }
    setResizing(true)
  }
  return { resizing, startResize }
}
