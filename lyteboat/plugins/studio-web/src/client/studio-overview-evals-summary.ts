/**
 * The evals' figures on the overview: the latest run's passed cases at the
 * port, and how many cases the agents have in the output box.
 * @module @lyteboat/studio-web/client/studio-overview-evals-summary
 */

import type { StudioFleetEvalSummary } from '@lyteboat/contracts/studio'
import { studioDrawingCount } from './studio-drawing-text.ts'

/** One figure and its unit, or a sentence alone when there is no figure to show. */
export interface StudioOverviewFigure {
  value: string | null
  text: string
}

/** What the evals' port and output box show, and where each leads. */
export interface StudioOverviewEvals {
  port: StudioOverviewFigure & { to: string }
  output: StudioOverviewFigure & { to: string; note: string | null }
}

/** Which agents have no case yet; null when none has one, which the zero already says. */
function missingCasesNote(agents: StudioFleetEvalSummary['agents'], agentName: (agentId: string) => string): string | null {
  const [first, ...others] = agents.filter(agent => agent.caseCount === 0)
  if (first === undefined || others.length + 1 === agents.length) return null
  return others.length === 0 ? `${agentName(first.agentId)}还没有用例` : `${String(others.length + 1)} 个智能体还没有用例`
}

/** @param agentName - the name to write for an agent's id. */
export function studioOverviewEvals({ agents, latestRun }: StudioFleetEvalSummary, agentName: (agentId: string) => string): StudioOverviewEvals {
  const caseCount = agents.reduce((total, agent) => total + agent.caseCount, 0)
  const mostCases = Math.max(0, ...agents.map(agent => agent.caseCount))
  const largest = mostCases === 0 ? undefined : agents.find(agent => agent.caseCount === mostCases)
  return {
    port: latestRun === undefined
      ? { value: null, text: '还没跑过', to: '/evals' }
      : { value: `${String(latestRun.passedCases)} / ${String(latestRun.totalCases)}`, text: '最近一次通过', to: `/evals/${encodeURIComponent(latestRun.agentId)}/runs` },
    output: {
      value: studioDrawingCount(caseCount),
      text: '条用例',
      note: missingCasesNote(agents, agentName),
      to: largest === undefined ? '/evals' : `/evals/${encodeURIComponent(largest.agentId)}/datasets`,
    },
  }
}
