/**
 * A page that works in days needs the zone the server counts them in, and the
 * browser must not guess it. The gate shows such a page only once the shell has
 * read the zone, and offers to read it again when it could not.
 * @module @lyteboat/studio-web/client/studio-time-zone-gate
 */

import type { ReactNode } from 'react'
import { useStudioShell } from './studio-shell.tsx'

/** Wrap a page that calls {@link useStudioTimeZone}. */
export function StudioTimeZoneGate({ children }: { children: ReactNode }) {
  const { timeZone, timeZoneError, readTimeZone } = useStudioShell()
  if (timeZone !== null) return children
  return (
    <div className="overview-page">
      <div className="overview-empty">
        {timeZoneError === null ? '载入中…' : `载入失败：${timeZoneError}`}
        {timeZoneError !== null && <button className="btn" onClick={() => void readTimeZone()} type="button">重试</button>}
      </div>
    </div>
  )
}

/** The IANA zone the Studio's days are counted in; only inside {@link StudioTimeZoneGate}. */
export function useStudioTimeZone(): string {
  const { timeZone } = useStudioShell()
  if (timeZone === null) throw new Error('useStudioTimeZone must be used inside StudioTimeZoneGate')
  return timeZone
}
