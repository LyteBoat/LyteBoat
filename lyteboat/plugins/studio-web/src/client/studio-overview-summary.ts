/**
 * What the overview reads: every agent's turns by skill over the chosen days,
 * and the evals' summary.
 * @module @lyteboat/studio-web/client/studio-overview-summary
 */

import { useEffect, useState } from 'react'
import type { StudioAgent, StudioFleetAgentTurns } from '@lyteboat/contracts/studio'
import { studioApi } from './studio-api-client.ts'
import type { StudioDayRange } from './studio-days.ts'
import { studioLoadOf, type StudioLoad } from './studio-load-state.ts'
import { studioOverviewEvals, type StudioOverviewEvals } from './studio-overview-evals-summary.ts'
import { studioAgentName } from './studio-shell.tsx'

/** The turns of the chosen days. */
interface StudioOverviewFleet {
  agents: StudioFleetAgentTurns[]
  /** False only when no agent has had a conversation at any time. */
  everTalked: boolean
}

/** The overview's two parts. */
export interface StudioOverviewSummary {
  fleet: StudioLoad<StudioOverviewFleet>
  evals: StudioLoad<StudioOverviewEvals>
}

const NOTHING_READ: StudioOverviewSummary = { fleet: { state: 'loading' }, evals: { state: 'loading' } }

/** Whether every part has arrived or failed. */
export function isStudioOverviewComplete({ fleet, evals }: StudioOverviewSummary): boolean {
  return fleet.state !== 'loading' && evals.state !== 'loading'
}

/** @returns a lookup of the name to write for an agent's id; the id itself for an agent that is not mounted. */
export function studioAgentNamesOf(agents: readonly StudioAgent[]): (agentId: string) => string {
  const names = new Map(agents.map(agent => [agent.id, studioAgentName(agent)]))
  return agentId => names.get(agentId) ?? agentId
}

/** The sessions are asked about only when the days have no turn; a test conversation counts as one. */
async function readStudioOverviewFleet(range: StudioDayRange, agents: readonly StudioAgent[]): Promise<StudioOverviewFleet> {
  const { agents: turns } = await studioApi.fleetOverview(range)
  if (turns.some(agent => agent.turnCount > 0)) return { agents: turns, everTalked: true }
  const answers = await Promise.all(agents.map(agent => studioApi.sessions(agent.id, { limit: 1 })))
  return { agents: turns, everTalked: answers.some(answer => answer.sessions.length > 0) }
}

/**
 * Reads both parts side by side; one failing leaves the other alone. On the
 * first visit each part shows as it arrives. When other days are chosen the
 * old figures stay until all the new ones are in, so the page neither blinks
 * nor mixes two periods.
 * @param ready - whether the agents are read; the evals' note names one of them.
 */
export function useStudioOverviewSummary({ agents, ready, range: { fromDay, toDay } }: {
  agents: readonly StudioAgent[]
  ready: boolean
  range: StudioDayRange
}): StudioOverviewSummary {
  const [shown, setShown] = useState(NOTHING_READ)

  useEffect(() => {
    if (!ready) return undefined
    let cancelled = false
    let read = NOTHING_READ
    function receive(part: Partial<StudioOverviewSummary>): void {
      if (cancelled) return
      const next = { ...read, ...part }
      read = next
      setShown(current => isStudioOverviewComplete(next) || !isStudioOverviewComplete(current) ? next : current)
    }

    const agentName = studioAgentNamesOf(agents)
    void studioLoadOf(readStudioOverviewFleet({ fromDay, toDay }, agents)).then(fleet => receive({ fleet }))
    void studioLoadOf(studioApi.fleetEvalSummary().then(answer => studioOverviewEvals(answer, agentName))).then(evals => receive({ evals }))
    return () => { cancelled = true }
  }, [agents, ready, fromDay, toDay])

  return shown
}
