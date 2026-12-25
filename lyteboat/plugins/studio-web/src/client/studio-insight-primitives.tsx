/**
 * The 业务洞察 page's small parts: a section's head, a data bar, a metric
 * cell, a segmented filter, and the block a failed reading shows.
 * @module @lyteboat/studio-web/client/studio-insight-primitives
 */

import type { ReactNode } from 'react'

/** A section's head: its title, the count beside it, and what sits at its right end. */
export function StudioInsightSectionHead({ title, count, children }: { title: string; count?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flywheel-section-head">
      <h2>{title}</h2>
      {count !== undefined && count !== null && <span className="flywheel-count">{count}</span>}
      {children !== undefined && children !== null && children !== false && <div className="flywheel-right">{children}</div>}
    </div>
  )
}

/** A bar filled to `ratio` (0 to 1); `fixed` gives it the width a table column holds. */
export function StudioInsightBar({ ratio, fixed = false }: { ratio: number; fixed?: boolean }) {
  const width = Math.max(0, Math.min(100, ratio * 100))
  return (
    <span className={`flywheel-bar ${fixed ? 'fixed' : ''}`}>
      {width > 0 && <i style={{ width: `${String(width)}%` }} />}
    </span>
  )
}

/** One figure with its label and the note after it. */
export function StudioInsightMetric({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="flywheel-metric">
      <small>{label}</small>
      <b>{value}</b>
      {note !== undefined && note !== null && <em>{note}</em>}
    </div>
  )
}

/** A filter of a few options, one pressed. */
export function StudioInsightSegmented<T extends string>({ label, options, value, onChange }: {
  label: string
  options: readonly { id: T; label: string }[]
  value: T
  onChange(id: T): void
}) {
  return (
    <div aria-label={label} className="segmented" role="group">
      {options.map(option => (
        <button aria-pressed={option.id === value} className="segmented-option" key={option.id} onClick={() => onChange(option.id)} type="button">{option.label}</button>
      ))}
    </div>
  )
}

/** Why a reading failed, and a retry. */
export function StudioInsightLoadError({ error, onRetry }: { error: string; onRetry(): void }) {
  return (
    <div className="flywheel-error" role="alert">
      载入失败：{error}
      <button className="flywheel-link" onClick={onRetry} style={{ marginLeft: 8 }} type="button">重试</button>
    </div>
  )
}
