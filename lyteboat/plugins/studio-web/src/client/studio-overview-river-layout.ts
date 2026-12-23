/**
 * Where everything in the overview's river sits, in CSS pixels; a band's
 * height is proportional to its turns.
 * @module @lyteboat/studio-web/client/studio-overview-river-layout
 */

import type { StudioRiverAgentRow, StudioRiverModel, StudioRiverSkillRow } from './studio-overview-river-model.ts'

const HEADER_HEIGHT = 52
const ROW_MIN_HEIGHT = 18
const ROW_GAP = 5
const AGENT_GAP = 9
/** Name and turn count, one under the other. */
const AGENT_MIN_HEIGHT = 36
const FEW_AGENTS = 3
const FLOW_HEIGHT_FEW_AGENTS = 264
const FLOW_HEIGHT_CROWDED = 480
const PX_PER_TURN_MAX = 6
const BODY_MIN_HEIGHT = 338
/** The least room the body keeps around its bands. */
const BODY_FREE_MIN = 80
const AGENT_X = 170
const SKILL_COLUMN_SHARE = 0.281
const OUTPUT_HEIGHT = 80
const OUTPUT_WIDTH = 286
const OUTPUT_TOP_MIN = 256
/** From the middle of the body's free room down to the output box. */
const OUTPUT_DROP = 108

/** The widths of the bars that mark an agent and a skill. */
export const STUDIO_RIVER_AGENT_BAR = 10
export const STUDIO_RIVER_SKILL_BAR = 8

interface StudioRiverSpan {
  y: number
  height: number
}

/** The turns that went from an agent to one of its skills. */
export interface StudioRiverBand {
  key: string
  from: StudioRiverSpan & { x: number }
  to: StudioRiverSpan & { x: number }
}

/** A skill's bar, the band's height; `key` is unique among all agents' skills. */
export interface StudioPlacedSkill extends StudioRiverSpan {
  row: StudioRiverSkillRow
  key: string
}

/** An agent's bar and its skills. */
export interface StudioPlacedAgent extends StudioRiverSpan {
  row: StudioRiverAgentRow
  skills: StudioPlacedSkill[]
}

/** The whole river; `columns` holds each column's x. */
export interface StudioRiverLayout {
  columns: { agent: number; skill: number; output: number }
  height: number
  agents: StudioPlacedAgent[]
  bands: StudioRiverBand[]
  /** The evals' output box, in the output column. */
  output: StudioRiverSpan & { width: number }
}

/** A band's outline, as a path's `d`. */
export function studioRiverBandPath({ from, to }: StudioRiverBand): string {
  const mid = String((from.x + to.x) / 2)
  const [startX, endX] = [String(from.x), String(to.x)]
  const [a, b] = [from.y.toFixed(1), to.y.toFixed(1)]
  const [c, d] = [(to.y + to.height).toFixed(1), (from.y + from.height).toFixed(1)]
  return `M${startX} ${a}C${mid} ${a} ${mid} ${b} ${endX} ${b}V${c}C${mid} ${c} ${mid} ${d} ${startX} ${d}z`
}

/** The center line of a band from `start` of the way along, so a streak on it does not cross what is written over its first part. */
export function studioRiverBandCourse({ from, to }: StudioRiverBand, start: number): string {
  const mid = (from.x + to.x) / 2
  const y1 = from.y + from.height * 0.5
  const y2 = to.y + to.height * 0.5
  type Point = readonly [x: number, y: number]
  const between = (p: Point, q: Point): Point => [p[0] + (q[0] - p[0]) * start, p[1] + (q[1] - p[1]) * start]
  // De Casteljau: the part of the curve after `start` is itself a cubic.
  const a = between([from.x, y1], [mid, y1])
  const b = between([mid, y1], [mid, y2])
  const c = between([mid, y2], [to.x, y2])
  const ab = between(a, b)
  const bc = between(b, c)
  const text = (point: Point): string => point.map(coordinate => coordinate.toFixed(1)).join(' ')
  return `M${text(between(ab, bc))}C${text(bc)} ${text(c)} ${text([to.x, y2])}`
}

function skillsHeightOf(agent: StudioRiverAgentRow, pxPerTurn: number): number {
  return agent.skills.reduce((total, row) => total + Math.max(row.turnCount * pxPerTurn, ROW_MIN_HEIGHT) + ROW_GAP, -ROW_GAP)
}

function blockHeightOf(agent: StudioRiverAgentRow, pxPerTurn: number): number {
  return Math.max(skillsHeightOf(agent, pxPerTurn), AGENT_MIN_HEIGHT)
}

function placeAgents(agents: readonly StudioRiverAgentRow[], pxPerTurn: number, top: number): StudioPlacedAgent[] {
  let blockTop = top
  return agents.map((row) => {
    const blockHeight = blockHeightOf(row, pxPerTurn)
    let y = blockTop + (blockHeight - skillsHeightOf(row, pxPerTurn)) / 2
    const skills = row.skills.map((skill) => {
      const height = skill.turnCount * pxPerTurn
      const slot = Math.max(height, ROW_MIN_HEIGHT)
      const placed = { row: skill, key: `${row.key}/${skill.key}`, y: y + (slot - height) / 2, height }
      y += slot + ROW_GAP
      return placed
    })
    const height = row.turnCount * pxPerTurn
    const center = blockTop + blockHeight / 2
    blockTop += blockHeight + ROW_GAP + AGENT_GAP
    return { row, skills, y: center - height / 2, height }
  })
}

function bandsOf(agent: StudioPlacedAgent, columns: StudioRiverLayout['columns']): StudioRiverBand[] {
  let y = agent.y
  return agent.skills.map((skill) => {
    const band = {
      key: skill.key,
      from: { x: columns.agent + STUDIO_RIVER_AGENT_BAR, y, height: skill.height },
      to: { x: columns.skill, y: skill.y, height: skill.height },
    }
    y += skill.height
    return band
  })
}

/** Lay `model` out at `width`. */
export function studioRiverLayout(model: StudioRiverModel, width: number): StudioRiverLayout {
  const outputX = width - 24 - OUTPUT_WIDTH
  const columns = { agent: AGENT_X, skill: Math.round(AGENT_X + (outputX - AGENT_X) * SKILL_COLUMN_SHARE), output: outputX }
  const flowHeight = model.agents.length <= FEW_AGENTS ? FLOW_HEIGHT_FEW_AGENTS : FLOW_HEIGHT_CROWDED
  const pxPerTurn = model.turnCount > 0 ? Math.min(PX_PER_TURN_MAX, flowHeight / model.turnCount) : 0
  const rowsHeight = model.agents.reduce((total, agent) => total + blockHeightOf(agent, pxPerTurn) + ROW_GAP + AGENT_GAP, -ROW_GAP - AGENT_GAP)
  const turnsHeight = model.turnCount * pxPerTurn
  const bodyHeight = Math.max(rowsHeight, BODY_MIN_HEIGHT, turnsHeight + BODY_FREE_MIN)
  const agents = placeAgents(model.agents, pxPerTurn, HEADER_HEIGHT + (bodyHeight - rowsHeight) / 2)
  const outputTop = Math.max(OUTPUT_TOP_MIN, Math.min((bodyHeight - turnsHeight) / 2 + OUTPUT_DROP, bodyHeight - OUTPUT_HEIGHT))
  return {
    columns,
    agents,
    bands: agents.flatMap(agent => bandsOf(agent, columns)),
    height: Math.ceil(HEADER_HEIGHT + bodyHeight + 20),
    output: { y: HEADER_HEIGHT + outputTop, height: OUTPUT_HEIGHT, width: OUTPUT_WIDTH },
  }
}
