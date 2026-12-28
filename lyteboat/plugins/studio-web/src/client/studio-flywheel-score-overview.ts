/**
 * The flywheel's scores on the overview: where a figure that sums every agent
 * leads, what the 业务洞察 port and its output box show, what the 飞轮 port
 * and its output box show (the issues for whoever may see them, the
 * low-scored turns for a viewer), and the issues waiting on the way into 飞轮
 * and into 评测. The figures are those of `GET flywheel/fleet-summary` over
 * the overview's days.
 * @module @lyteboat/studio-web/client/studio-flywheel-score-overview
 */

import type { FlywheelIssueFlow } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelFleetSummary } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_FLYWHEEL_LOW_TURN_BELOW, STUDIO_SCORING_MAX_SCORE, studioScoringTotalText } from './studio-flywheel-scoring.ts'
import { studioRecentDays, type StudioDayRange } from './studio-days.ts'
import { studioDrawingCount } from './studio-drawing-text.ts'
import { STUDIO_FLYWHEEL_PATH, studioFlywheelPath, type StudioFlywheelTabId } from './studio-flywheel-workspace.ts'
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

function sumOf<Agent>(agents: readonly Agent[], pick: (agent: Agent) => number): number {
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
  if (isEveryScoringOff(agents)) {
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

/** What the 飞轮 port and its output box show, and where each leads. */
export type StudioFlywheelIssuesStop = StudioFlywheelInsightStop

/**
 * Issues waiting on the way into a page. `moved` is how many moved on inside
 * the days it was counted over; with issues waiting, none moved means the
 * work is stuck.
 */
export interface StudioFlywheelBacklog {
  into: 'flywheel' | 'evals'
  waiting: number
  moved: number
  waitingText: string
  /** The page that lists what is waiting. */
  waitingTo: string
  /** What moved on in the overview's days, written between the two output boxes. */
  movedText?: string
}

/** How many days back from today the backlogs' `moved` is counted over. */
const BACKLOG_MOVED_DAYS = 7

/**
 * The color of the river says whether work is stuck now, so what moved on is
 * counted over the last days, whichever days the overview shows.
 * @param summary - the figures over the overview's days.
 * @param range - those days.
 * @param today - today, in the Studio's time zone.
 * @returns the days to read the figures over as well; null when the overview's own figures do: it shows those days, or nobody's issues are in them (a viewer's summary, no agent).
 */
export function studioFlywheelBacklogDays({ agents }: StudioFlywheelFleetSummary, range: StudioDayRange, today: string): StudioDayRange | null {
  const recent = studioRecentDays(today, BACKLOG_MOVED_DAYS)
  if (recent.fromDay === range.fromDay && recent.toDay === range.toDay) return null
  return agents.some(agent => agent.issues !== null) ? recent : null
}

/** Nothing waits; some wait and some moved on; some wait and none moved. */
export type StudioFlywheelBacklogTone = 'clear' | 'slow' | 'stuck'

/** An agent whose issues the caller may see. */
type StudioFlywheelFleetIssues = StudioFlywheelFleetScores & { issues: FlywheelIssueFlow }

function isEveryScoringOff(agents: readonly StudioFlywheelFleetScores[]): boolean {
  return agents.length > 0 && agents.every(agent => !agent.evaluationEnabled)
}

/** The agents with their issues; none for a viewer, whose summary carries no issues. */
function agentsWithIssues(agents: readonly StudioFlywheelFleetScores[]): StudioFlywheelFleetIssues[] {
  return agents.flatMap(agent => agent.issues === null ? [] : [{ ...agent, issues: agent.issues }])
}

/** The tab of 飞轮 of the agent that weighs most in a figure, with the overview's days and, after them, `filter`; the page's root when the flywheel knows no agent. */
function flywheelFleetPath<Agent extends StudioFlywheelFleetScores>(agents: readonly Agent[], tab: StudioFlywheelTabId, weigh: (agent: Agent) => number, daySearch: string, filter?: string): string {
  const [first, ...others] = agents
  if (first === undefined) return STUDIO_FLYWHEEL_PATH
  const heaviest = others.reduce((best, agent) => weigh(agent) > weigh(best) ? agent : best, first)
  const search = filter === undefined ? daySearch : `${daySearch === '' ? '?' : `${daySearch}&`}${filter}`
  return studioFlywheelPath(heaviest.agentId, tab, search)
}

/**
 * @param agents - the agents the flywheel knows.
 * @param daySearch - the query, `?` included, that keeps the overview's days.
 * @returns 对话明细 of the agent with the most low turns, showing those turns; the page's root when the flywheel knows no agent.
 */
export function studioFlywheelLowTurnsPath(agents: readonly StudioFlywheelFleetScores[], daySearch: string): string {
  return flywheelFleetPath(agents, 'turns', agent => agent.lowCount, daySearch, 'quality=low')
}

function openIssuesPath(agents: readonly StudioFlywheelFleetIssues[], daySearch: string): string {
  return flywheelFleetPath(agents, 'issues', agent => agent.issues.open, daySearch, 'status=open')
}

/**
 * @param summary - every agent's judged turns and, for whoever may see them, issues over the overview's days.
 * @param daySearch - the query, `?` included, that keeps those days.
 * @returns the 飞轮 port and output box: the issues nobody has decided on and those fixed; for a viewer the turns that scored low, in both; one sentence in both while every agent's scoring is off.
 */
export function studioFlywheelIssuesStop({ agents }: StudioFlywheelFleetSummary, daySearch: string): StudioFlywheelIssuesStop {
  if (isEveryScoringOff(agents)) {
    const quiet = { value: null, text: SCORING_OFF_TEXT, to: STUDIO_FLYWHEEL_PATH }
    return { port: quiet, output: { ...quiet, note: null } }
  }
  const judged = agentsWithIssues(agents)
  if (judged.length === 0) {
    const low = {
      value: studioDrawingCount(sumOf(agents, agent => agent.lowCount)),
      text: `轮低于 ${String(STUDIO_FLYWHEEL_LOW_TURN_BELOW)} 分`,
      to: studioFlywheelLowTurnsPath(agents, daySearch),
    }
    return { port: low, output: { ...low, note: null } }
  }
  return {
    port: { value: studioDrawingCount(sumOf(judged, agent => agent.issues.open)), text: '条待确认', to: openIssuesPath(judged, daySearch) },
    output: {
      value: studioDrawingCount(sumOf(judged, agent => agent.issues.fixed)),
      text: '条已修复',
      note: `另有 ${String(sumOf(judged, agent => agent.issues.confirmed))} 条已确认`,
      to: flywheelFleetPath(judged, 'issues', agent => agent.issues.fixed + agent.issues.confirmed, daySearch),
    },
  }
}

/**
 * @param summary - the figures over the overview's days: what waits, and the texts and links.
 * @param daySearch - the query, `?` included, that keeps those days.
 * @param movedIn - the figures whose days `moved` is counted over; the overview's own days when left out.
 * @returns the issues waiting to be confirmed, on the way into 飞轮, and the confirmed ones waiting for an eval case, on the way into 评测; none for a viewer and while every agent's scoring is off.
 */
export function studioFlywheelBacklogs(summary: StudioFlywheelFleetSummary, daySearch: string, movedIn: StudioFlywheelFleetSummary = summary): StudioFlywheelBacklog[] {
  const judged = agentsWithIssues(summary.agents)
  if (judged.length === 0 || isEveryScoringOff(summary.agents)) return []
  const moved = agentsWithIssues(movedIn.agents)
  const open = sumOf(judged, agent => agent.issues.open)
  const awaitingCase = sumOf(judged, agent => agent.issues.awaitingCase)
  return [
    {
      into: 'flywheel',
      waiting: open,
      moved: sumOf(moved, agent => agent.issues.handledInWindow),
      waitingText: `${String(open)} 条待确认`,
      waitingTo: openIssuesPath(judged, daySearch),
    },
    {
      into: 'evals',
      waiting: awaitingCase,
      moved: sumOf(moved, agent => agent.issues.convertedInWindow),
      waitingText: `${String(awaitingCase)} 条等着转用例`,
      waitingTo: flywheelFleetPath(judged, 'issues', agent => agent.issues.awaitingCase, daySearch, 'status=confirmed'),
      movedText: `${String(sumOf(judged, agent => agent.issues.convertedInWindow))} 条转成用例`,
    },
  ]
}

/** @returns how a backlog colors the river in front of its page. */
export function studioFlywheelBacklogTone(backlog: StudioFlywheelBacklog | undefined): StudioFlywheelBacklogTone {
  if (backlog === undefined || backlog.waiting === 0) return 'clear'
  return backlog.moved > 0 ? 'slow' : 'stuck'
}
