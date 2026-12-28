/**
 * The small parts 深度评审, 问题 and the session page share: a review's
 * verdict badge, an issue's five-step progress, a segmented filter whose
 * options carry counts, a figure that can be marked as an error, and how
 * these pages write a count.
 * @module @lyteboat/studio-web/client/studio-flywheel-review-primitives
 */

import type { ReactNode } from 'react'
import type { FlywheelIssueStatus, FlywheelVerdict } from '@lyteboat/contracts/flywheel'
import { STUDIO_FLYWHEEL_REVIEW_VERDICT_LABELS, studioFlywheelIssueStep } from './studio-flywheel-labels.ts'

const PROGRESS_STEPS = [0, 1, 2, 3, 4]

/** A count with thousands separators; a dash for none. */
export function studioFlywheelCountText(count: number | null | undefined): string {
  return count === null || count === undefined ? '—' : count.toLocaleString('en-US')
}

/** A review turn's verdict; 未评 for a turn without one. */
export function StudioFlywheelVerdictBadge({ verdict }: { verdict: FlywheelVerdict | undefined }) {
  if (verdict === undefined) return <span className="flywheel-sub">{STUDIO_FLYWHEEL_REVIEW_VERDICT_LABELS.unjudged}</span>
  const tone = verdict === 'bad' ? 'err' : verdict === 'good' ? '' : 'warn'
  return <span className={`badge ${tone} flywheel-badge-plain`}>{STUDIO_FLYWHEEL_REVIEW_VERDICT_LABELS[verdict]}</span>
}

/** How far an issue has come, as five marks. */
export function StudioFlywheelIssueProgress({ status }: { status: FlywheelIssueStatus }) {
  const current = studioFlywheelIssueStep(status)
  return (
    <span aria-hidden="true" className="flywheel-progress">
      {PROGRESS_STEPS.map(step => <i className={step < current ? 'done' : step === current ? 'current' : undefined} key={step} />)}
    </span>
  )
}

/** A filter of a few options, one pressed, each with the count it would list. */
export function StudioFlywheelCountedSegments<T extends string>({ label, options, value, onChange }: {
  label: string
  options: readonly { id: T; label: string; count?: number | undefined }[]
  value: T
  onChange(id: T): void
}) {
  return (
    <div aria-label={label} className="segmented" role="group">
      {options.map(option => (
        <button aria-pressed={option.id === value} className="segmented-option" key={option.id} onClick={() => onChange(option.id)} type="button">
          {option.label}
          {option.count !== undefined && <span className="flywheel-segmented-count">{option.count}</span>}
        </button>
      ))}
    </div>
  )
}

/** One figure with its label and the note after it; `error` marks a figure that needs a look. */
export function StudioFlywheelFigure({ label, value, note, error = false }: { label: string; value: ReactNode; note?: ReactNode; error?: boolean }) {
  return (
    <div className="flywheel-metric">
      <small>{label}</small>
      <b className={error ? 'err' : undefined}>{value}</b>
      {note !== undefined && note !== null && <em>{note}</em>}
    </div>
  )
}
