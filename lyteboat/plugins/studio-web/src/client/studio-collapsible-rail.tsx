/**
 * The collapse affordance of a list-and-detail section's left list:
 * {@link useStudioRailCollapse} keeps whether a list is collapsed (per key, in
 * this browser, so the choice outlives a navigation); {@link StudioRailToggle}
 * collapses it from the list's heading; {@link StudioCollapsedRail} is the thin
 * strip shown in its place, which expands it on click. The section adds its own
 * class to its grid while the list is collapsed.
 * @module @lyteboat/studio-web/client/studio-collapsible-rail
 */

import { useCallback, useState } from 'react'
import { keepStudioStorage, readStudioStorage } from './studio-browser-storage.ts'
import { ChevronRightIcon } from './studio-icons.tsx'

const STUDIO_RAIL_STORAGE_PREFIX = 'lyteboat-studio:rail:'

/**
 * Whether a list is collapsed, and the toggle that flips it.
 * @param key - the list's name, unique across the pages (`agent-skills`).
 * @returns `[collapsed, toggle]`.
 */
export function useStudioRailCollapse(key: string): [boolean, () => void] {
  const storageKey = `${STUDIO_RAIL_STORAGE_PREFIX}${key}`
  const [collapsed, setCollapsed] = useState(() => readStudioStorage(storageKey) === '1')
  const toggle = useCallback(() => {
    const next = !collapsed
    setCollapsed(next)
    keepStudioStorage(storageKey, next ? '1' : '0')
  }, [collapsed, storageKey])
  return [collapsed, toggle]
}

/** The chevron in an expanded list's heading; it points inward, toward the collapse. */
export function StudioRailToggle({ label = '收起列表', onToggle }: { label?: string; onToggle(): void }) {
  return (
    <button aria-label={label} className="studio-rail-toggle" onClick={onToggle} title={label} type="button">
      <ChevronRightIcon style={{ transform: 'rotate(180deg)' }} />
    </button>
  )
}

/** The strip in place of a collapsed list: its item count and its name, written vertically. */
export function StudioCollapsedRail({ label, count, onExpand }: { label: string; count?: number | string; onExpand(): void }) {
  return (
    <button aria-label={`展开${label}`} className="studio-rail-collapsed" onClick={onExpand} title={`展开${label}`} type="button">
      <span className="studio-rail-collapsed-chevron"><ChevronRightIcon /></span>
      {count !== undefined && <span className="studio-rail-collapsed-count">{count}</span>}
      <span className="studio-rail-collapsed-label">{label}</span>
    </button>
  )
}
