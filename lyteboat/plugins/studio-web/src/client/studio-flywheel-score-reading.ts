/**
 * Reads the scores of the session a page shows, while the Studio shows the
 * flywheel.
 * @module @lyteboat/studio-web/client/studio-flywheel-score-reading
 */

import { useEffect, useState } from 'react'
import { studioApi } from './studio-api-client.ts'
import { readStudioFlywheelSessionScores, type StudioFlywheelScoresByTurn } from './studio-flywheel-score-session.ts'
import { useStudioShell } from './studio-shell.tsx'

const NO_SCORES: StudioFlywheelScoresByTurn = new Map()

/**
 * A session's scores while the Studio shows the flywheel; none before they
 * arrive, when they cannot be read, and for a Studio without the flywheel,
 * which is never asked.
 */
export function useStudioFlywheelSessionScores(agentId: string, sessionId: string): StudioFlywheelScoresByTurn {
  const shown = useStudioShell().flywheelShown === true
  const [read, setRead] = useState<{ agentId: string; sessionId: string; scores: StudioFlywheelScoresByTurn } | null>(null)

  useEffect(() => {
    if (!shown) return undefined
    let cancelled = false
    void readStudioFlywheelSessionScores(offset => studioApi.flywheelSessionScores(agentId, sessionId, offset), () => cancelled).then(
      (scores) => { if (scores !== null) setRead({ agentId, sessionId, scores }) },
      // Scores that cannot be read leave the session as it is without them; the page has no error to show for it.
      () => undefined,
    )
    return () => { cancelled = true }
  }, [agentId, sessionId, shown])

  // Another session's scores are dropped at once, before its own arrive.
  return shown && read !== null && read.agentId === agentId && read.sessionId === sessionId ? read.scores : NO_SCORES
}
