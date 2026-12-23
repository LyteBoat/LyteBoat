/**
 * An element's width, for the drawings that lay themselves out in pixels.
 * @module @lyteboat/studio-web/client/studio-element-width
 */

import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/**
 * @returns the ref to put on the element, and its content width in CSS pixels, kept current as it resizes; null until measured.
 */
export function useStudioElementWidth<T extends HTMLElement>(): readonly [RefObject<T>, number | null] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState<number | null>(null)

  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return undefined
    const observer = new ResizeObserver((entries) => {
      const latest = entries.at(-1)
      if (latest !== undefined) setWidth(Math.round(latest.contentRect.width))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return [ref, width]
}
