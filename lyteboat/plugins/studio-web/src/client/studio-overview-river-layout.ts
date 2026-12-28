/**
 * Where everything in the overview's river sits, in CSS pixels; a band's
 * height is proportional to its turns. A model with scores gets a score
 * column between the skills and the output boxes.
 * @module @lyteboat/studio-web/client/studio-overview-river-layout
 */

import type { StudioRiverAgentRow, StudioRiverModel, StudioRiverScores, StudioRiverSkillRow } from './studio-overview-river-model.ts'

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
const SCORE_COLUMN_SHARE = 0.74
const SCORE_GAP_MAX = 64
/** A score's name and turn count, one under the other. */
const SCORE_LABEL_HEIGHT = 40
const OUTPUT_HEIGHT = 80
const OUTPUT_WIDTH = 286
const OUTPUT_TOP_MIN = 256
/** From the middle of the body's free room down to the output box. */
const OUTPUT_DROP = 108
/** From the header down to the first output box. */
const OUTPUT_BOXES_TOP = 20
/** Between two output boxes when a caption stands over the lower one, and when a link runs between them. */
const OUTPUT_CAPTION_GAP = 34
const OUTPUT_LINK_GAP = 42
/** How far over the low band the second output box begins. */
const OUTPUT_LOW_LEAD = 14

/** The widths of the bars that mark an agent, and a skill or a score. */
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

/** How a band's turns scored; a good band keeps the river's own tone. */
export type StudioRiverScoreTone = 'flow' | 'low' | 'unscored'

/** The turns of one tone that went from a skill to its score, or from a score to an output box. */
export interface StudioRiverScoreBand extends StudioRiverBand {
  tone: StudioRiverScoreTone
}

/** A skill's bar, the band's height; `key` is unique among all agents' skills. */
export interface StudioPlacedSkill extends StudioRiverSpan {
  row: StudioRiverSkillRow
  key: string
  /** The part of the bar, from its top, that stands for the low turns. */
  lowHeight: number
}

/** An agent's bar and its skills. */
export interface StudioPlacedAgent extends StudioRiverSpan {
  row: StudioRiverAgentRow
  skills: StudioPlacedSkill[]
}

/** The score column and what leaves it. */
export interface StudioRiverScoreColumn {
  x: number
  good: StudioRiverSpan
  low: StudioRiverSpan
  unscored: StudioRiverSpan
  /** From each skill to the three scores; `key` is the skill's with `/low`, `/good`, or `/unscored`. */
  bands: StudioRiverScoreBand[]
  /** The 业务洞察 output box, as wide as the evals'. */
  insight: StudioRiverSpan
  /** The good turns on their way into 业务洞察; null without one. */
  insightBand: StudioRiverScoreBand | null
  /** The 飞轮 output box, level with the low turns. */
  flywheel: StudioRiverSpan
  /** The low turns on their way into 飞轮; null without one. */
  flywheelBand: StudioRiverScoreBand | null
}

/** The whole river; `columns` holds each column's x. */
export interface StudioRiverLayout {
  columns: { agent: number; skill: number; output: number }
  height: number
  agents: StudioPlacedAgent[]
  bands: StudioRiverBand[]
  /** The evals' output box, in the output column. */
  output: StudioRiverSpan & { width: number }
  /** Null when the model carries no scores. */
  scores: StudioRiverScoreColumn | null
}

/** A band's outline, as a path's `d`. */
export function studioRiverBandPath({ from, to }: StudioRiverBand): string {
  const mid = String((from.x + to.x) / 2)
  const [startX, endX] = [String(from.x), String(to.x)]
  const [a, b] = [from.y.toFixed(1), to.y.toFixed(1)]
  const [c, d] = [(to.y + to.height).toFixed(1), (from.y + from.height).toFixed(1)]
  return `M${startX} ${a}C${mid} ${a} ${mid} ${b} ${endX} ${b}V${c}C${mid} ${c} ${mid} ${d} ${startX} ${d}z`
}

/**
 * A line along a band, for a streak to run on.
 * @param start - the share of the way along where the line begins, so a streak does not cross what is written over the band's first part.
 * @param share - the share of the band's height the line runs at; its middle by default.
 */
export function studioRiverBandCourse({ from, to }: StudioRiverBand, start: number, share = 0.5): string {
  const mid = (from.x + to.x) / 2
  const y1 = from.y + from.height * share
  const y2 = to.y + to.height * share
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
      const placed = { row: skill, key: `${row.key}/${skill.key}`, y: y + (slot - height) / 2, height, lowHeight: skill.lowCount * pxPerTurn }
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

/** The three scores, one under the other, in the body's free room; with nothing scored the one band sits in the middle. */
function scoreSpans({ goodCount, lowCount, unscoredCount }: StudioRiverScores, pxPerTurn: number, bodyHeight: number): Pick<StudioRiverScoreColumn, 'good' | 'low' | 'unscored'> {
  const heights = { good: goodCount * pxPerTurn, low: lowCount * pxPerTurn, unscored: unscoredCount * pxPerTurn }
  const free = bodyHeight - heights.good - heights.low - heights.unscored
  const gap = Math.min(free / 2.5, SCORE_GAP_MAX)
  // A thin band is shorter than its own caption, which must stay clear of the heading.
  const captionInset = Math.max(0, (SCORE_LABEL_HEIGHT - heights.good) / 2)
  const good = { y: HEADER_HEIGHT + Math.max((free - 2 * gap) / 2, captionInset), height: heights.good }
  const low = { y: good.y + good.height + gap, height: heights.low }
  const unscoredY = goodCount + lowCount === 0 ? HEADER_HEIGHT + (bodyHeight - heights.unscored) / 2 : low.y + low.height + gap
  return { good, low, unscored: { y: unscoredY, height: heights.unscored } }
}

/** Each skill's turns on their way to the three scores: the low ones leave from the top of its bar, and every score stacks what arrives in the skills' order. */
function scoreBandsOf(agents: readonly StudioPlacedAgent[], spans: Pick<StudioRiverScoreColumn, 'good' | 'low' | 'unscored'>, pxPerTurn: number, fromX: number, toX: number): StudioRiverScoreBand[] {
  const next = { good: spans.good.y, low: spans.low.y, unscored: spans.unscored.y }
  return agents.flatMap(agent => agent.skills).flatMap((skill) => {
    const { turnCount, lowCount, unscoredCount } = skill.row
    let y = skill.y
    const parts = [['low', lowCount], ['good', turnCount - lowCount - unscoredCount], ['unscored', unscoredCount]] as const
    return parts.flatMap(([part, count]): StudioRiverScoreBand[] => {
      if (count <= 0) return []
      const height = count * pxPerTurn
      const band = { key: `${skill.key}/${part}`, tone: part === 'good' ? 'flow' as const : part, from: { x: fromX, y, height }, to: { x: toX, y: next[part], height } }
      y += height
      next[part] += height
      return [band]
    })
  })
}

/**
 * The output boxes beside the scores: 业务洞察 level with the good turns,
 * 飞轮 level with the low ones, and the evals under it.
 */
function scoredOutputs({ good, low }: Pick<StudioRiverScoreColumn, 'good' | 'low'>, bodyHeight: number): { insight: StudioRiverSpan; flywheel: StudioRiverSpan; evals: StudioRiverSpan } {
  const boxesTop = HEADER_HEIGHT + OUTPUT_BOXES_TOP
  const bottom = HEADER_HEIGHT + bodyHeight
  const secondY = Math.max(boxesTop + OUTPUT_HEIGHT + OUTPUT_CAPTION_GAP, Math.min(low.y - OUTPUT_LOW_LEAD, bottom - 2 * OUTPUT_HEIGHT - OUTPUT_LINK_GAP))
  const insightY = Math.min(Math.max(good.y + good.height / 2 - OUTPUT_HEIGHT / 2, boxesTop), secondY - OUTPUT_CAPTION_GAP - OUTPUT_HEIGHT)
  return {
    insight: { y: insightY, height: OUTPUT_HEIGHT },
    flywheel: { y: secondY, height: OUTPUT_HEIGHT },
    evals: { y: secondY + OUTPUT_HEIGHT + OUTPUT_LINK_GAP, height: OUTPUT_HEIGHT },
  }
}

/** The turns of one score on their way into an output box, no higher than the box and centered on it. */
function outputBand(key: string, tone: StudioRiverScoreTone, from: StudioRiverSpan & { x: number }, box: StudioRiverSpan, x: number): StudioRiverScoreBand {
  const height = Math.min(from.height, box.height)
  return { key, tone, from, to: { x, y: box.y + (box.height - height) / 2, height } }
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
  const shared = { columns, agents, bands: agents.flatMap(agent => bandsOf(agent, columns)), height: Math.ceil(HEADER_HEIGHT + bodyHeight + 20) }
  if (model.scores === null) {
    const outputTop = Math.max(OUTPUT_TOP_MIN, Math.min((bodyHeight - turnsHeight) / 2 + OUTPUT_DROP, bodyHeight - OUTPUT_HEIGHT))
    return { ...shared, output: { y: HEADER_HEIGHT + outputTop, height: OUTPUT_HEIGHT, width: OUTPUT_WIDTH }, scores: null }
  }
  const scoreX = Math.round(AGENT_X + (outputX - AGENT_X) * SCORE_COLUMN_SHARE)
  const spans = scoreSpans(model.scores, pxPerTurn, bodyHeight)
  const { insight, flywheel, evals } = scoredOutputs(spans, bodyHeight)
  const leavesAt = scoreX + STUDIO_RIVER_SKILL_BAR
  return {
    ...shared,
    output: { ...evals, width: OUTPUT_WIDTH },
    scores: {
      x: scoreX,
      ...spans,
      bands: scoreBandsOf(agents, spans, pxPerTurn, columns.skill + STUDIO_RIVER_SKILL_BAR, scoreX),
      insight,
      insightBand: model.scores.goodCount > 0 ? outputBand('good', 'flow', { x: leavesAt, ...spans.good }, insight, outputX) : null,
      flywheel,
      flywheelBand: model.scores.lowCount > 0 ? outputBand('low', 'low', { x: leavesAt, ...spans.low }, flywheel, outputX) : null,
    },
  }
}
