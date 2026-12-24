/**
 * The river on the lower half of the overview, before any drawing: which
 * agents and skills get a row of their own, and what goes into 其他.
 * @module @lyteboat/studio-web/client/studio-overview-river-model
 */

import type { StudioFleetAgentTurns, StudioFleetToolErrors } from '@lyteboat/contracts/studio'

const MAX_AGENT_ROWS = 7
const MAX_SKILL_ROWS = 7
/** Beyond this many agents each one names only its busiest skills. */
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

/** The rows, the busiest agent first, and every turn they stand for. */
export interface StudioRiverModel {
  agents: StudioRiverAgentRow[]
  turnCount: number
}

function turnsOf(rows: readonly { turnCount: number }[]): number {
  return rows.reduce((total, row) => total + row.turnCount, 0)
}

function byTurns(a: { turnCount: number; label: string }, b: { turnCount: number; label: string }): number {
  return b.turnCount - a.turnCount || a.label.localeCompare(b.label)
}

function restRow(rows: readonly { turnCount: number }[], label: string, to: string): StudioRiverSkillRow {
  return { key: REST_KEY, label, to, turnCount: turnsOf(rows), toolErrors: null }
}

function namedSkillCount(skillCount: number, hasUnskilled: boolean, crowded: boolean): number {
  if (crowded) return NAMED_SKILLS_WHEN_CROWDED
  return skillCount + (hasUnskilled ? 1 : 0) > MAX_SKILL_ROWS ? MAX_SKILL_ROWS - 1 : MAX_SKILL_ROWS
}

function agentRow({ agentId, turnCount, skills }: StudioFleetAgentTurns, label: string, crowded: boolean, daySearch: string): StudioRiverAgentRow {
  const agentPath = `/agents/${encodeURIComponent(agentId)}`
  const to = `${agentPath}/overview${daySearch}`
  const unskilled = skills.filter(skill => skill.skillId === null)
  const rows = skills.flatMap(({ skillId, turnCount: skillTurns, toolErrors }): StudioRiverSkillRow[] => skillId === null ? [] : [{
    key: skillId,
    label: skillId,
    to: `${agentPath}/skills?skill=${encodeURIComponent(skillId)}`,
    turnCount: skillTurns,
    toolErrors: toolErrors ?? null,
  }]).sort(byTurns)
  const named = rows.slice(0, namedSkillCount(rows.length, unskilled.length > 0, crowded))
  const rest = [...unskilled, ...rows.slice(named.length)]
  return { key: agentId, label, to, turnCount, skills: rest.length > 0 ? [...named, restRow(rest, REST_LABEL, to)] : named }
}

/**
 * @param fleet - every agent's turns by skill.
 * @param agentName - the name to write for an agent's id.
 * @param daySearch - the query, `?` included, that opens an agent on the same days.
 */
export function studioRiverModel(fleet: readonly StudioFleetAgentTurns[], agentName: (agentId: string) => string, daySearch: string): StudioRiverModel {
  const all = fleet.map(agent => agentRow(agent, agentName(agent.agentId), fleet.length > FEW_AGENTS, daySearch)).sort(byTurns)
  const turnCount = turnsOf(all)
  if (all.length <= MAX_AGENT_ROWS) return { agents: all, turnCount }
  const rest = all.slice(MAX_AGENT_ROWS - 1)
  const to = `/agents${daySearch}`
  return {
    agents: [
      ...all.slice(0, MAX_AGENT_ROWS - 1),
      { key: REST_KEY, label: REST_LABEL, to, turnCount: turnsOf(rest), skills: [restRow(rest, `${String(rest.length)} 个智能体`, to)] },
    ],
    turnCount,
  }
}
