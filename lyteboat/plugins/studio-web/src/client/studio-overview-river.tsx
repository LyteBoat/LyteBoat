/**
 * The lower half of the overview: agents, their skills, and the evals that
 * come out of them, as bands whose height is the number of turns.
 * @module @lyteboat/studio-web/client/studio-overview-river
 */

import { Link } from 'react-router-dom'
import { StudioFlowStreaks } from './studio-drawing-flow-streaks.tsx'
import { studioDrawingCount, studioDrawingFitText, studioDrawingTextWidth } from './studio-drawing-text.ts'
import type { StudioLoad } from './studio-load-state.ts'
import type { StudioOverviewEvals } from './studio-overview-evals-summary.ts'
import {
  STUDIO_RIVER_AGENT_BAR,
  STUDIO_RIVER_SKILL_BAR,
  studioRiverBandCourse,
  studioRiverBandPath,
  studioRiverLayout,
  type StudioPlacedAgent,
  type StudioPlacedSkill,
  type StudioRiverLayout,
} from './studio-overview-river-layout.ts'
import type { StudioRiverModel, StudioRiverSkillRow } from './studio-overview-river-model.ts'

const MARGIN_X = 24
/** Room a failing tool keeps when a long skill name competes for it. */
const TOOL_NAME_RESERVE = 110
const TOOL_NAME_MIN = 40
const STREAK_LENGTH = 22
const STREAK_SECONDS = 9
/** Far enough along that the tail of a streak does not show left of the agent's bar. */
const STREAK_START = 0.1
const STREAK_PHASE_STEP = 0.19

/** What is written beside a skill's bar, cut to the room before the next column. */
function skillCaption({ label: skill, toolErrors }: StudioRiverSkillRow, room: number) {
  const errorText = toolErrors === null ? '' : `出错 ${String(toolErrors.errorCount)} / ${String(toolErrors.callCount)}`
  const errorWidth = errorText === '' ? 0 : studioDrawingTextWidth(errorText, 11) + 6
  const toolReserve = toolErrors === null ? 0 : Math.min(studioDrawingTextWidth(toolErrors.toolName, 11) + 8, TOOL_NAME_RESERVE)
  const label = studioDrawingFitText(skill, 13, room - errorWidth - toolReserve)
  const labelWidth = studioDrawingTextWidth(label, 13)
  const toolRoom = room - labelWidth - errorWidth - 8
  const toolName = toolErrors !== null && toolRoom > TOOL_NAME_MIN ? studioDrawingFitText(toolErrors.toolName, 11, toolRoom) : ''
  const toolWidth = toolName === '' ? 0 : studioDrawingTextWidth(toolName, 11) + 8
  return { label, labelWidth, toolName, toolWidth, errorText }
}

function RiverAgentLabel({ agent: { row, y, height }, barX }: { agent: StudioPlacedAgent; barX: number }) {
  const middle = y + height / 2
  return (
    <Link aria-label={`${row.label}：${String(row.turnCount)} 轮`} className="overview-link" to={row.to}>
      <title>{row.label}</title>
      <rect className="overview-bar" height={height} rx="2" width={STUDIO_RIVER_AGENT_BAR} x={barX} y={y} />
      <text className="overview-name" x={MARGIN_X} y={middle - 2}>{studioDrawingFitText(row.label, 14, barX - 32)}</text>
      <text className="overview-unit" x={MARGIN_X} y={middle + 16}>{studioDrawingCount(row.turnCount)} 轮</text>
    </Link>
  )
}

function RiverSkillLabel({ skill: { row, y, height }, barX, room }: { skill: StudioPlacedSkill; barX: number; room: number }) {
  const caption = skillCaption(row, room)
  const textX = barX + 16
  const baseline = y + height / 2 + 5
  return (
    <Link aria-label={`${row.label}：${String(row.turnCount)} 轮`} className="overview-link" to={row.to}>
      <title>{row.label}</title>
      <rect className="overview-bar" height={height} width={STUDIO_RIVER_SKILL_BAR} x={barX} y={y} />
      <text className="overview-skill" x={textX} y={baseline}>{caption.label}</text>
      {caption.toolName !== '' && (
        <text className="overview-tool" x={textX + caption.labelWidth + 8} y={baseline}>{caption.toolName}</text>
      )}
      {caption.errorText !== '' && (
        <text className="overview-tool-errors" x={textX + caption.labelWidth + caption.toolWidth + 6} y={baseline}>{caption.errorText}</text>
      )}
    </Link>
  )
}

function RiverEvalsBox({ evals, x, span: { y, height, width } }: { evals: StudioLoad<StudioOverviewEvals>; x: number; span: StudioRiverLayout['output'] }) {
  const { value, text, note, to } = evals.state === 'ready' ? evals.data.output : { value: null, text: '载入失败', note: null, to: '/evals' }
  const textX = x + 16
  return (
    <>
      <text className="overview-caption" x={x} y={y - 10}>智能体优化</text>
      <Link aria-label={`评测：${value ?? ''} ${text}`} className="overview-link" to={to}>
        <rect className="overview-output" height={height} rx="6" width={width} x={x} y={y} />
        <text className="overview-name" x={textX} y={y + 24}>评测</text>
        <text className="overview-chevron" textAnchor="end" x={x + width - 16} y={y + 24}>›</text>
        <text x={textX} y={y + 49}>
          {value !== null && <tspan className="overview-value">{value}</tspan>}
          <tspan className="overview-unit" dx={value === null ? 0 : 6}>{text}</tspan>
        </text>
        {note !== null && <text className="overview-unit" x={textX} y={y + 69}>{studioDrawingFitText(note, 12, width - 32)}</text>}
      </Link>
    </>
  )
}

/** A streak from each agent to its busiest skill. */
function RiverStreaks({ layout }: { layout: StudioRiverLayout }) {
  const busiest = layout.agents.flatMap((agent) => {
    const turnCount = Math.max(...agent.skills.map(skill => skill.row.turnCount))
    const key = turnCount > 0 ? agent.skills.find(skill => skill.row.turnCount === turnCount)?.key : undefined
    return layout.bands.filter(band => band.key === key)
  })
  return busiest.map((band, index) => (
    <StudioFlowStreaks
      className="overview-streak-calm"
      duration={STREAK_SECONDS}
      key={band.key}
      length={STREAK_LENGTH}
      path={studioRiverBandCourse(band, STREAK_START)}
      phase={index * STREAK_PHASE_STEP}
    />
  ))
}

/** The drawing at `width`; `evals` has settled. */
export function StudioOverviewRiver({ width, model, evals }: { width: number; model: StudioRiverModel; evals: StudioLoad<StudioOverviewEvals> }) {
  const layout = studioRiverLayout(model, width)
  const { columns, height } = layout
  const headings: readonly (readonly [x: number, text: string])[] = [[MARGIN_X, '智能体'], [columns.skill, '技能'], [columns.output, '产出']]

  return (
    <div className="overview-layers" style={{ height }}>
      <svg aria-hidden="true" className="overview-drawing" height={height} width={width}>
        {layout.bands.map(band => <path className="overview-band overview-band-flow" d={studioRiverBandPath(band)} key={band.key} />)}
      </svg>
      <svg aria-hidden="true" className="overview-drawing overview-drawing-moving" height={height} width={width}>
        <RiverStreaks layout={layout} />
      </svg>
      <svg className="overview-drawing overview-drawing-labels" height={height} width={width}>
        {headings.map(([x, text]) => <text className="overview-caption" key={x} x={x} y="28">{text}</text>)}
        <line className="overview-rule" x1={MARGIN_X} x2={width - MARGIN_X} y1="38.5" y2="38.5" />
        {layout.agents.map(agent => <RiverAgentLabel agent={agent} barX={columns.agent} key={agent.row.key} />)}
        {layout.agents.flatMap(agent => agent.skills).map(skill => (
          <RiverSkillLabel barX={columns.skill} key={skill.key} room={columns.output - columns.skill - 40} skill={skill} />
        ))}
        <RiverEvalsBox evals={evals} span={layout.output} x={columns.output} />
      </svg>
    </div>
  )
}
