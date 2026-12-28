/**
 * What the overview reads: every agent's turns by skill over the chosen days,
 * the evals' summary, and, while the Studio shows the flywheel, how those
 * turns scored and, for whoever may see issues, the same figures over the
 * last days, which say whether the issues waiting are moving.
 * @module @lyteboat/studio-web/client/studio-overview-summary
 */

import { useEffect, useState } from 'react'
import type { StudioAgent, StudioFleetAgentTurns } from '@lyteboat/contracts/studio'
import type { StudioFlywheelFleetSummary } from '@lyteboat/contracts/studio-flywheel'
import { studioApi } from './studio-api-client.ts'
import type { StudioDayRange } from './studio-days.ts'
import { studioFlywheelBacklogDays } from './studio-flywheel-score-overview.ts'
import { studioLoadOf, studioPartsShown, type StudioLoad } from './studio-load-state.ts'
import { studioOverviewEvals, type StudioOverviewEvals } from './studio-overview-evals-summary.ts'
import { studioAgentName } from './studio-shell.tsx'

/** The turns of the chosen days. */
interface StudioOverviewFleet {
  agents: StudioFleetAgentTurns[]
  /** False only when no agent has had a conversation at any time. */
  everTalked: boolean
}

/** The overview's parts. */
export interface StudioOverviewSummary {
  fleet: StudioLoad<StudioOverviewFleet>
  evals: StudioLoad<StudioOverviewEvals>
  /** The flywheel's judged turns over the same days; null when they are not asked for. */
  scores: StudioLoad<StudioFlywheelFleetSummary> | null
  /** The flywheel's figures over the last days, which the backlogs' color reads; null when `scores` serves for it or could not be read. It arrives together with `scores`. */
  recentScores: StudioFlywheelFleetSummary | null
}

function nothingRead(scored: boolean): StudioOverviewSummary {
  return { fleet: { state: 'loading' }, evals: { state: 'loading' }, scores: scored ? { state: 'loading' } : null, recentScores: null }
}

/** Whether every part has arrived or failed. */
export function isStudioOverviewComplete({ fleet, evals, scores }: StudioOverviewSummary): boolean {
  return fleet.state !== 'loading' && evals.state !== 'loading' && scores?.state !== 'loading'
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

/** The flywheel's figures over the chosen days, and over the last days when the backlogs need those too; a failed second reading leaves the first to serve. */
async function readStudioOverviewScores(range: StudioDayRange, today: string): Promise<Pick<StudioOverviewSummary, 'scores' | 'recentScores'>> {
  const scores = await studioLoadOf(studioApi.flywheelFleetSummary(range))
  const recentDays = scores.state === 'ready' ? studioFlywheelBacklogDays(scores.data, range, today) : null
  if (recentDays === null) return { scores, recentScores: null }
  const recent = await studioLoadOf(studioApi.flywheelFleetSummary(recentDays))
  return { scores, recentScores: recent.state === 'ready' ? recent.data : null }
}

/**
 * Reads the parts side by side; one failing leaves the others alone. On the
 * first visit each part shows as it arrives. When other days are chosen the
 * old figures stay until all the new ones are in, so the page neither blinks
 * nor mixes two periods.
 * @param ready - whether the agents are read (the evals' note names one of them) and whether the Studio shows the flywheel is known.
 * @param scored - whether the Studio shows the flywheel; its endpoint is called only then.
 * @param today - today, in the Studio's time zone.
 */
export function useStudioOverviewSummary({ agents, ready, scored, range: { fromDay, toDay }, today }: {
  agents: readonly StudioAgent[]
  ready: boolean
  scored: boolean
  range: StudioDayRange
  today: string
}): StudioOverviewSummary {
  const [shown, setShown] = useState(() => nothingRead(scored))

  useEffect(() => {
    if (!ready) return undefined
    let cancelled = false
    let read = nothingRead(scored)
    function receive(part: Partial<StudioOverviewSummary>): void {
      if (cancelled) return
      const next = { ...read, ...part }
      read = next
      setShown(current => studioPartsShown(current, next, isStudioOverviewComplete))
    }

    const agentName = studioAgentNamesOf(agents)
    void studioLoadOf(readStudioOverviewFleet({ fromDay, toDay }, agents)).then(fleet => receive({ fleet }))
    void studioLoadOf(studioApi.fleetEvalSummary().then(answer => studioOverviewEvals(answer, agentName))).then(evals => receive({ evals }))
    if (scored) void readStudioOverviewScores({ fromDay, toDay }, today).then(receive)
    return () => { cancelled = true }
  }, [agents, ready, scored, fromDay, toDay, today])

  return shown
}
