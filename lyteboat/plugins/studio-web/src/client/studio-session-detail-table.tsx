/**
 * The property table a timeline row opens to: labels on the left, values on
 * the right. Facts sit two pairs per line; long content (a reply, thinking, a
 * tool's arguments) takes a whole line, in a block that scrolls inside itself.
 * A narrow detail lays the table out in one column.
 * @module @lyteboat/studio-web/client/studio-session-detail-table
 */

import { Fragment, type ReactNode } from 'react'

/** A label and its short value. */
export interface StudioSessionDetailFact {
  label: string
  value: ReactNode
  mono?: boolean
  title?: string
  /** Shown only where the detail is too narrow for the timeline's time column. */
  narrowOnly?: boolean
}

/** Marks a line only lyteboat has. */
function studioSessionOwnClass(lyteboatOnly: boolean): string {
  return lyteboatOnly ? ' studio-session-badge' : ''
}

/** The table: its facts, then its lines and blocks. */
export function StudioSessionDetailTable({ facts, children }: { facts: readonly StudioSessionDetailFact[]; children?: ReactNode }) {
  const wideFacts = facts.filter(fact => fact.narrowOnly !== true).length
  return (
    <div className="sdt-grid">
      {facts.map(fact => (
        <Fragment key={fact.label}>
          <div className={`sdt-k${fact.narrowOnly === true ? ' sdt-narrow-only' : ''}`}>{fact.label}</div>
          <div className={`sdt-v${fact.mono === true ? ' mono' : ''}${fact.narrowOnly === true ? ' sdt-narrow-only' : ''}`} title={fact.title}>{fact.value}</div>
        </Fragment>
      ))}
      {/* An odd number of facts leaves half a line; fill it so the rule under the line runs full width. */}
      {wideFacts % 2 === 1 && (
        <>
          <div className="sdt-k sdt-wide-only" />
          <div className="sdt-v sdt-wide-only" />
        </>
      )}
      {children}
    </div>
  )
}

/** A short value that takes the rest of the line. */
export function StudioSessionDetailLine({ label, lyteboatOnly = false, children }: { label: string; lyteboatOnly?: boolean; children: ReactNode }) {
  return (
    <>
      <div className={`sdt-k${studioSessionOwnClass(lyteboatOnly)}`}>{label}</div>
      <div className={`sdt-v sdt-span${studioSessionOwnClass(lyteboatOnly)}`}>{children}</div>
    </>
  )
}

/** Long content: the label, with an optional toggle under it, on the left and the block on the right. */
export function StudioSessionDetailBlock({ label, action, lyteboatOnly = false, children }: { label: string; action?: ReactNode; lyteboatOnly?: boolean; children: ReactNode }) {
  return (
    <>
      <div className={`sdt-k sdt-k-block${studioSessionOwnClass(lyteboatOnly)}`}>
        <span>{label}</span>
        {action}
      </div>
      <div className={`sdt-v sdt-v-block${studioSessionOwnClass(lyteboatOnly)}`}>{children}</div>
    </>
  )
}

/** The block of long content; past its height it scrolls inside, and the timeline stays put. */
export function StudioSessionLongText({ children, tone, mono = false }: { children: ReactNode; tone?: 'err' | 'muted' | undefined; mono?: boolean }) {
  return (
    // A scroller must be reachable by keyboard to be scrolled without a mouse.
    <div className={`sdt-block${mono ? ' mono' : ''}${tone === undefined ? '' : ` sdt-block-${tone}`}`} tabIndex={0}>
      {children}
    </div>
  )
}

/** A text button in a line; `count` says, after it, how much it opens. */
export function StudioSessionDetailAction({ children, count, onClick }: { children: ReactNode; count?: string; onClick(): void }) {
  return (
    <span className="sdt-act-wrap">
      <button className="sdt-act" onClick={onClick} type="button">{children}</button>
      {count !== undefined && <span className="sdt-cnt">{count}</span>}
    </span>
  )
}

/** The toggle under a block's label (`看原文`). */
export function StudioSessionBlockToggle({ children, onClick }: { children: ReactNode; onClick(): void }) {
  return <button className="sdt-act sdt-k-action" onClick={onClick} type="button">{children}</button>
}
