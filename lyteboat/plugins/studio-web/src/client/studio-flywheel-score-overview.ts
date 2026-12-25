/**
 * The flywheel's scores on the overview: where a figure that sums every agent
 * leads, and what the 业务洞察 port and its output box show. The figures are
 * those of `GET flywheel/fleet-summary` over the overview's days.
 * @module @lyteboat/studio-web/client/studio-flywheel-score-overview
 */

import type { StudioFlywheelFleetSummary } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_SCORING_MAX_SCORE, studioScoringTotalText } from './studio-flywheel-scoring.ts'
import { studioDrawingCount } from './studio-drawing-text.ts'
import { STUDIO_INSIGHT_PATH, studioInsightPath, type StudioInsightTabId } from './studio-insight-workspace.ts'
import type { StudioOverviewFigure } from './studio-overview-evals-summary.ts'

/** One agent's judged turns over the overview's days. */
export type StudioFlywheelFleetScores = StudioFlywheelFleetSummary['agents'][number]

/** What the 业务洞察 port and its output box show, and where each leads. */
export interface StudioFlywheelInsightStop {
  port: StudioOverviewFigure & { to: string }
  output: StudioOverviewFigure & { to: string; note: string | null }
}

const SCORING_OFF_TEXT = '飞轮已关闭'

function sumOf(agents: readonly StudioFlywheelFleetScores[], pick: (agent: StudioFlywheelFleetScores) => number): number {
  return agents.reduce((total, agent) => total + pick(agent), 0)
}

/**
 * Where a figure of all agents leads. The page behind it shows one agent, so
 * it opens the agent that weighs most in the figure; the first of equals.
 * @param agents - the agents the flywheel knows.
 * @param tab - the tab of 业务洞察 to open.
 * @param weigh - an agent's share of the figure.
 * @param daySearch - the query, `?` included, that keeps the overview's days.
 * @returns that agent's tab; the page's root when the flywheel knows no agent.
 */
export function studioFlywheelFleetPath(
  agents: readonly StudioFlywheelFleetScores[],
  tab: StudioInsightTabId,
  weigh: (agent: StudioFlywheelFleetScores) => number,
  daySearch: string,
): string {
  const [first, ...others] = agents
  if (first === undefined) return STUDIO_INSIGHT_PATH
  const heaviest = others.reduce((best, agent) => weigh(agent) > weigh(best) ? agent : best, first)
  return studioInsightPath(heaviest.agentId, tab, daySearch)
}

/**
 * @param summary - every agent's judged turns over the overview's days.
 * @param daySearch - the query, `?` included, that keeps those days.
 * @returns the port's mean score over all agents and the output box's new-demand turns; one sentence in both while every agent's scoring is off.
 */
export function studioFlywheelInsightStop({ agents, userCount }: StudioFlywheelFleetSummary, daySearch: string): StudioFlywheelInsightStop {
  if (agents.length > 0 && agents.every(agent => !agent.evaluationEnabled)) {
    const quiet = { value: null, text: SCORING_OFF_TEXT, to: STUDIO_INSIGHT_PATH }
    return { port: quiet, output: { ...quiet, note: null } }
  }
  const scoredCount = sumOf(agents, agent => agent.scoredCount)
  const to = studioFlywheelFleetPath(agents, 'overview', agent => agent.turnCount, daySearch)
  return {
    port: scoredCount > 0
      ? { value: studioScoringTotalText(sumOf(agents, agent => agent.scoreSum) / scoredCount), text: `均分，满分 ${String(STUDIO_SCORING_MAX_SCORE)}`, to }
      : { value: null, text: '还没评分', to },
    output: {
      value: studioDrawingCount(sumOf(agents, agent => agent.newDemandCount)),
      text: '轮新需求',
      note: `共 ${String(userCount)} 个用户`,
      to: studioFlywheelFleetPath(agents, 'overview', agent => agent.newDemandCount, daySearch),
    },
  }
}
