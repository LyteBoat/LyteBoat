/**
 * The river on the lower half of the overview, before any drawing: which
 * agents and skills get a row of their own, what goes into 其他, and, with the
 * flywheel's scores, how each row's turns split into low, good, and not scored.
 * The turn counts are the turn metrics'; the scores only split them.
 * @module @lyteboat/studio-web/client/studio-overview-river-model
 */

import type { StudioFleetAgentTurns, StudioFleetToolErrors } from '@lyteboat/contracts/studio'
import type { StudioFlywheelFleetSummary } from '@lyteboat/contracts/studio-flywheel'
import { studioFlywheelFleetPath, studioFlywheelLowTurnsPath, type StudioFlywheelFleetScores } from './studio-flywheel-score-overview.ts'
import { studioInsightPath } from './studio-insight-workspace.ts'

const MAX_AGENT_ROWS = 7
const MAX_SKILL_ROWS = 7
/** Beyond this many agents each one names only its weakest skills, its busiest when none has a low turn. */
const FEW_AGENTS = 3
const NAMED_SKILLS_WHEN_CROWDED = 3
const REST_LABEL = '其他'
/** No agent and no skill has an empty id. */
const REST_KEY = ''

/** One skill's turns, or 其他. */
export interface StudioRiverSkillRow {
  key: string
  label: string
  to: string
  turnCount: number
  /** The turns of `turnCount` scored under 3. */
  lowCount: number
  /** The turns of `turnCount` without a score; all of them when the flywheel's scores are not read. */
  unscoredCount: number
  toolErrors: StudioFleetToolErrors | null
}

/** One agent's turns and the skills they went to, or 其他. */
export interface StudioRiverAgentRow {
  key: string
  label: string
  to: string
  turnCount: number
  skills: StudioRiverSkillRow[]
}

/** How every turn of the river scored, and where the good and the low ones lead. */
export interface StudioRiverScores {
  goodCount: number
  lowCount: number
  unscoredCount: number
  /** The 总览 tab of the agent with the most good turns. */
  goodTo: string
  /** 对话明细 of the agent with the most low turns, showing those turns. */
  lowTo: string
}

/** The rows, the busiest agent first, and every turn they stand for. */
export interface StudioRiverModel {
  agents: StudioRiverAgentRow[]
  turnCount: number
  /** Null when the flywheel's scores are not read: the river then ends at the skills. */
  scores: StudioRiverScores | null
}

/** The scores that count among some judged turns, and how many of them are low. */
interface StudioRiverJudgedTurns {
  scoredCount: number
  lowCount: number
}

const NOTHING_JUDGED: StudioRiverJudgedTurns = { scoredCount: 0, lowCount: 0 }

function sumOf<Row>(rows: readonly Row[], pick: (row: Row) => number): number {
  return rows.reduce((total, row) => total + pick(row), 0)
}

function byTurns(a: { turnCount: number; label: string }, b: { turnCount: number; label: string }): number {
  return b.turnCount - a.turnCount || a.label.localeCompare(b.label)
}

function mergedRow(rows: readonly StudioRiverSkillRow[], label: string, to: string): StudioRiverSkillRow {
  return {
    key: REST_KEY,
    label,
    to,
    turnCount: sumOf(rows, row => row.turnCount),
    lowCount: sumOf(rows, row => row.lowCount),
    unscoredCount: sumOf(rows, row => row.unscoredCount),
    toolErrors: null,
  }
}

function namedSkillCount(skillCount: number, hasUnskilled: boolean, crowded: boolean): number {
  if (crowded) return NAMED_SKILLS_WHEN_CROWDED
  return skillCount + (hasUnskilled ? 1 : 0) > MAX_SKILL_ROWS ? MAX_SKILL_ROWS - 1 : MAX_SKILL_ROWS
}

/** The flywheel counts a turn under its primary capability, the metrics under the skill active at its end, so a skill can have more scores than turns; the surplus is left out. */
function scoreSplit(turnCount: number, judged: StudioRiverJudgedTurns): Pick<StudioRiverSkillRow, 'lowCount' | 'unscoredCount'> {
  const scoredCount = Math.min(judged.scoredCount, turnCount)
  return { lowCount: Math.min(judged.lowCount, scoredCount), unscoredCount: turnCount - scoredCount }
}

/**
 * An agent's judged turns by the skill id of the river's rows.
 * @returns `named` by skill id, and `rest`: the turns the flywheel counts under no skill (the general answer, a candidate) or under one the river has no row for.
 */
function judgedTurnsBySkill(scores: StudioFlywheelFleetScores | undefined, skillIds: ReadonlySet<string>): { named: Map<string, StudioRiverJudgedTurns>; rest: StudioRiverJudgedTurns } {
  const named = new Map<string, StudioRiverJudgedTurns>()
  let rest = NOTHING_JUDGED
  for (const { skill, scoredCount, lowCount } of scores?.skills ?? []) {
    const rowId = skill !== undefined && skillIds.has(skill) ? skill : null
    const held = rowId === null ? rest : named.get(rowId) ?? NOTHING_JUDGED
    const added = { scoredCount: held.scoredCount + scoredCount, lowCount: held.lowCount + lowCount }
    if (rowId === null) rest = added
    else named.set(rowId, added)
  }
  return { named, rest }
}

function agentRow(
  { agentId, turnCount, skills }: StudioFleetAgentTurns,
  scores: StudioFlywheelFleetScores | undefined,
  label: string,
  crowded: boolean,
  daySearch: string,
): StudioRiverAgentRow {
  const agentPath = `/agents/${encodeURIComponent(agentId)}`
  const to = `${agentPath}/overview${daySearch}`
  // An agent with judged turns in these days has a 能力雷达 to show them by capability.
  const radarTo = scores !== undefined && scores.turnCount > 0 ? studioInsightPath(agentId, 'radar', daySearch) : null
  const judged = judgedTurnsBySkill(scores, new Set(skills.flatMap(skill => skill.skillId === null ? [] : [skill.skillId])))
  const unskilled = skills.filter(skill => skill.skillId === null)
  const unskilledTurns = sumOf(unskilled, skill => skill.turnCount)
  const rows = skills.flatMap(({ skillId, turnCount: skillTurns, toolErrors }): StudioRiverSkillRow[] => skillId === null ? [] : [{
    key: skillId,
    label: skillId,
    to: radarTo ?? `${agentPath}/skills?skill=${encodeURIComponent(skillId)}`,
    turnCount: skillTurns,
    ...scoreSplit(skillTurns, judged.named.get(skillId) ?? NOTHING_JUDGED),
    toolErrors: toolErrors ?? null,
  }]).sort((a, b) => b.lowCount - a.lowCount || byTurns(a, b))
  const named = rows.slice(0, namedSkillCount(rows.length, unskilled.length > 0, crowded))
  const rest = [
    ...unskilled.length > 0 ? [{ ...mergedRow([], REST_LABEL, to), turnCount: unskilledTurns, ...scoreSplit(unskilledTurns, judged.rest) }] : [],
    ...rows.slice(named.length),
  ]
  return { key: agentId, label, to, turnCount, skills: rest.length > 0 ? [...named, mergedRow(rest, REST_LABEL, radarTo ?? to)] : named }
}

function riverScores(agents: readonly StudioRiverAgentRow[], { agents: judgedAgents }: StudioFlywheelFleetSummary, daySearch: string): StudioRiverScores {
  const rows = agents.flatMap(agent => agent.skills)
  const lowCount = sumOf(rows, row => row.lowCount)
  const unscoredCount = sumOf(rows, row => row.unscoredCount)
  return {
    goodCount: sumOf(rows, row => row.turnCount) - lowCount - unscoredCount,
    lowCount,
    unscoredCount,
    goodTo: studioFlywheelFleetPath(judgedAgents, 'overview', agent => agent.scoredCount - agent.lowCount, daySearch),
    lowTo: studioFlywheelLowTurnsPath(judgedAgents, daySearch),
  }
}

/**
 * @param fleet - every agent's turns by skill.
 * @param agentName - the name to write for an agent's id.
 * @param daySearch - the query, `?` included, that opens an agent on the same days.
 * @param summary - the flywheel's judged turns over the same days; null when they are not read.
 */
export function studioRiverModel(
  fleet: readonly StudioFleetAgentTurns[],
  agentName: (agentId: string) => string,
  daySearch: string,
  summary: StudioFlywheelFleetSummary | null = null,
): StudioRiverModel {
  const judgedAgents = new Map(summary?.agents.map(agent => [agent.agentId, agent]))
  const all = fleet
    .map(agent => agentRow(agent, judgedAgents.get(agent.agentId), agentName(agent.agentId), fleet.length > FEW_AGENTS, daySearch))
    .sort(byTurns)
  const turnCount = sumOf(all, agent => agent.turnCount)
  const scores = summary === null ? null : riverScores(all, summary, daySearch)
  if (all.length <= MAX_AGENT_ROWS) return { agents: all, turnCount, scores }
  const rest = all.slice(MAX_AGENT_ROWS - 1)
  const to = `/agents${daySearch}`
  return {
    agents: [
      ...all.slice(0, MAX_AGENT_ROWS - 1),
      {
        key: REST_KEY,
        label: REST_LABEL,
        to,
        turnCount: sumOf(rest, agent => agent.turnCount),
        skills: [mergedRow(rest.flatMap(agent => agent.skills), `${String(rest.length)} 个智能体`, to)],
      },
    ],
    turnCount,
    scores,
  }
}
