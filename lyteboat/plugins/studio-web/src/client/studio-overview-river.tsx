/**
 * The lower half of the overview: agents, their skills, and the evals that
 * come out of them, as bands whose height is the number of turns. With the
 * flywheel's scores the bands go on from the skills to how the turns scored,
 * the good ones into 业务洞察 and the low ones into 飞轮, whose box is tied
 * to the evals' by the issues that became eval cases.
 * @module @lyteboat/studio-web/client/studio-overview-river
 */

import { Link } from 'react-router-dom'
import { StudioFlowStreaks } from './studio-drawing-flow-streaks.tsx'
import { studioDrawingCount, studioDrawingFitText, studioDrawingTextWidth } from './studio-drawing-text.ts'
import { studioFlywheelBacklogTone, type StudioFlywheelBacklog, type StudioFlywheelInsightStop, type StudioFlywheelIssuesStop } from './studio-flywheel-score-overview.ts'
import { STUDIO_FLYWHEEL_LOW_TURN_BELOW } from './studio-flywheel-scoring.ts'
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
  type StudioRiverBand,
  type StudioRiverLayout,
  type StudioRiverScoreColumn,
  type StudioRiverScoreTone,
} from './studio-overview-river-layout.ts'
import type { StudioRiverModel, StudioRiverScores, StudioRiverSkillRow } from './studio-overview-river-model.ts'

const MARGIN_X = 24
/** Room a failing tool keeps when a long skill name competes for it. */
const TOOL_NAME_RESERVE = 110
const TOOL_NAME_MIN = 40
const STREAK_LENGTH = 22
const STREAK_SECONDS = 9
/** Far enough along that the tail of a streak does not show left of the agent's bar. */
const STREAK_START = 0.1
const STREAK_PHASE_STEP = 0.19
const LOW_STREAK_SECONDS = 8
const LOW_STREAK_PHASE = 0.3
/** The streak into 业务洞察 runs near the band's upper edge, clear of the score's name. */
const INSIGHT_STREAK = { share: 0.2, phase: 0.11 }
/** The streak into 飞轮 runs along the middle of its band. */
const FLYWHEEL_STREAK = { share: 0.5, phase: 0.43, seconds: 7 }
const SCORE_LABEL_WIDTH = 100
const COURSE_START_MIN = 0.2
const COURSE_START_MAX = 0.8
const LOAD_FAILED = '载入失败'
const GOOD_LABEL = `${String(STUDIO_FLYWHEEL_LOW_TURN_BELOW)} 分及以上`
const LOW_LABEL = `低于 ${String(STUDIO_FLYWHEEL_LOW_TURN_BELOW)} 分`

/** What an output box says. */
type RiverOutputFigure = StudioOverviewEvals['output']

/** The earliest place on a band, as a share of its curve, that lies past `x`. */
function courseStartAfter({ from, to }: StudioRiverBand, x: number): number {
  const wanted = (x - from.x) / (to.x - from.x)
  for (let share = COURSE_START_MIN; share < COURSE_START_MAX; share += 0.02) {
    if (1.5 * share * (1 - share) + share ** 3 >= wanted) return share
  }
  return COURSE_START_MAX
}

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
  return { label, labelWidth, toolName, toolWidth, errorText, width: labelWidth + toolWidth + errorWidth }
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

/** @param scored - whether the river shows scores; the bar then marks the skill's low turns. */
function RiverSkillLabel({ skill: { row, y, height, lowHeight }, barX, room, scored }: { skill: StudioPlacedSkill; barX: number; room: number; scored: boolean }) {
  const caption = skillCaption(row, room)
  const textX = barX + 16
  const baseline = y + height / 2 + 5
  return (
    <Link aria-label={`${row.label}：${String(row.turnCount)} 轮${scored ? `，${LOW_LABEL} ${String(row.lowCount)} 轮` : ''}`} className="overview-link" to={row.to}>
      <title>{row.label}</title>
      <rect className="overview-bar" height={height} width={STUDIO_RIVER_SKILL_BAR} x={barX} y={y} />
      {scored && <rect className="overview-bar-low" height={lowHeight} width={STUDIO_RIVER_SKILL_BAR} x={barX} y={y} />}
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

/** One score's bar with its name and turns; a link when the score has a page. */
function RiverScoreLabel({ span: { y, height }, x, tone, label, count, to }: {
  span: { y: number; height: number }
  x: number
  tone: StudioRiverScoreTone
  label: string
  count: number
  to: string | null
}) {
  const middle = y + height / 2
  const content = (
    <>
      <rect className={`overview-score-bar overview-band-${tone}`} height={height} width={STUDIO_RIVER_SKILL_BAR} x={x} y={y} />
      <rect className="overview-hit" height="40" width="110" x={x} y={middle - 20} />
      <text className="overview-skill" x={x + 16} y={middle - 2}>{label}</text>
      <text className="overview-unit" x={x + 16} y={middle + 16}>{studioDrawingCount(count)} 轮</text>
    </>
  )
  return to === null
    ? <g>{content}</g>
    : <Link aria-label={`${label}：${String(count)} 轮`} className="overview-link" to={to}>{content}</Link>
}

function RiverScoreLabels({ column, scores }: { column: StudioRiverScoreColumn; scores: StudioRiverScores }) {
  return (
    <>
      {scores.goodCount + scores.lowCount > 0 && (
        <>
          <RiverScoreLabel count={scores.goodCount} label={GOOD_LABEL} span={column.good} to={scores.goodTo} tone="flow" x={column.x} />
          <RiverScoreLabel count={scores.lowCount} label={LOW_LABEL} span={column.low} to={scores.lowTo} tone="low" x={column.x} />
        </>
      )}
      <RiverScoreLabel count={scores.unscoredCount} label="没评分" span={column.unscored} to={null} tone="unscored" x={column.x} />
    </>
  )
}

/** @param warn - whether the box's outline says that work waits behind it. */
function RiverOutputBox({ name, figure: { value, text, note, to }, x, width, span: { y, height }, warn = false }: {
  name: string
  figure: RiverOutputFigure
  x: number
  width: number
  span: { y: number; height: number }
  warn?: boolean
}) {
  const textX = x + 16
  return (
    <Link aria-label={`${name}：${value ?? ''} ${text}`} className="overview-link" to={to}>
      <rect className={warn ? 'overview-output overview-output-warn' : 'overview-output'} height={height} rx="6" width={width} x={x} y={y} />
      <text className="overview-name" x={textX} y={y + 24}>{name}</text>
      <text className="overview-chevron" textAnchor="end" x={x + width - 16} y={y + 24}>›</text>
      <text x={textX} y={y + 49}>
        {value !== null && <tspan className="overview-value">{value}</tspan>}
        <tspan className="overview-unit" dx={value === null ? 0 : 6}>{text}</tspan>
      </text>
      {note !== null && <text className="overview-unit" x={textX} y={y + 69}>{studioDrawingFitText(note, 12, width - 32)}</text>}
    </Link>
  )
}

/** The line from the 飞轮 box down to the evals', and beside it the issues that became eval cases; red while confirmed issues wait and none became one. */
function RiverCaseLink({ toCases, x, from, to }: { toCases: StudioFlywheelBacklog; x: number; from: number; to: number }) {
  const tone = studioFlywheelBacklogTone(toCases)
  return (
    <>
      <path className={`overview-output-link overview-tone-${tone}`} d={`M${String(x + 30)} ${String(from)}V${String(to)}`} />
      <text className={tone === 'stuck' ? 'overview-tool-errors overview-link-text' : 'overview-unit'} x={x + 44} y={(from + to) / 2 + 4}>{toCases.movedText}</text>
    </>
  )
}

/**
 * The few bands a streak runs along: each agent's busiest skill, a skill with a failing tool on its way to the low scores, the good turns into 业务洞察, and the low ones into 飞轮.
 * @param flywheelDrawn - whether the 飞轮 box, and so the band into it, is drawn.
 */
function RiverStreaks({ layout, room, flywheelDrawn }: { layout: StudioRiverLayout; room: number; flywheelDrawn: boolean }) {
  const busiest = layout.agents.flatMap((agent) => {
    const turnCount = Math.max(...agent.skills.map(skill => skill.row.turnCount))
    const key = turnCount > 0 ? agent.skills.find(skill => skill.row.turnCount === turnCount)?.key : undefined
    return layout.bands.filter(band => band.key === key)
  })
  const failing = layout.agents.flatMap(agent => agent.skills).flatMap((skill) => {
    const band = skill.row.toolErrors === null ? undefined : layout.scores?.bands.find(scoreBand => scoreBand.key === `${skill.key}/low`)
    return band === undefined ? [] : [{ band, start: courseStartAfter(band, band.from.x + 16 + skillCaption(skill.row, room).width) }]
  })
  const insightBand = layout.scores?.insightBand ?? null
  const flywheelBand = flywheelDrawn ? layout.scores?.flywheelBand ?? null : null
  return (
    <>
      {busiest.map((band, index) => (
        <StudioFlowStreaks
          className="overview-streak-calm"
          duration={STREAK_SECONDS}
          key={band.key}
          length={STREAK_LENGTH}
          path={studioRiverBandCourse(band, STREAK_START)}
          phase={index * STREAK_PHASE_STEP}
        />
      ))}
      {failing.map(({ band, start }, index) => (
        <StudioFlowStreaks
          className="overview-streak-calm overview-tone-low"
          duration={LOW_STREAK_SECONDS}
          key={band.key}
          length={STREAK_LENGTH}
          path={studioRiverBandCourse(band, start)}
          phase={LOW_STREAK_PHASE + index * STREAK_PHASE_STEP}
        />
      ))}
      {insightBand !== null && (
        <StudioFlowStreaks
          className="overview-streak-calm overview-tone-flow"
          duration={STREAK_SECONDS}
          length={STREAK_LENGTH}
          path={studioRiverBandCourse(insightBand, courseStartAfter(insightBand, insightBand.from.x + SCORE_LABEL_WIDTH), INSIGHT_STREAK.share)}
          phase={INSIGHT_STREAK.phase}
        />
      )}
      {flywheelBand !== null && (
        <StudioFlowStreaks
          className="overview-streak-calm overview-tone-low"
          duration={FLYWHEEL_STREAK.seconds}
          length={STREAK_LENGTH}
          path={studioRiverBandCourse(flywheelBand, courseStartAfter(flywheelBand, flywheelBand.from.x + SCORE_LABEL_WIDTH), FLYWHEEL_STREAK.share)}
          phase={FLYWHEEL_STREAK.phase}
        />
      )}
    </>
  )
}

/**
 * The drawing at `width`; `evals` has settled.
 * @param insight - what the 业务洞察 box says; null when `model` carries no scores.
 * @param flywheel - what the 飞轮 box says; null when `model` carries no scores.
 * @param backlogs - the issues waiting on the way into 飞轮 and into 评测.
 */
export function StudioOverviewRiver({ width, model, evals, insight, flywheel, backlogs }: {
  width: number
  model: StudioRiverModel
  evals: StudioLoad<StudioOverviewEvals>
  insight: StudioFlywheelInsightStop | null
  flywheel: StudioFlywheelIssuesStop | null
  backlogs: readonly StudioFlywheelBacklog[]
}) {
  const layout = studioRiverLayout(model, width)
  const { columns, height, scores: scoreColumn } = layout
  const skillRoom = (scoreColumn?.x ?? columns.output) - columns.skill - 40
  const headings: readonly (readonly [x: number, text: string])[] = [
    [MARGIN_X, '智能体'],
    [columns.skill, '技能'],
    ...scoreColumn === null ? [] : [[scoreColumn.x, '自动评分'] as const],
    [columns.output, '产出'],
  ]
  const evalsFigure: RiverOutputFigure = evals.state === 'ready' ? evals.data.output : { value: null, text: LOAD_FAILED, note: null, to: '/evals' }
  const insightOutput = scoreColumn !== null && insight !== null ? { figure: insight.output, span: scoreColumn.insight } : null
  const flywheelOutput = scoreColumn !== null && flywheel !== null ? { figure: flywheel.output, span: scoreColumn.flywheel, band: scoreColumn.flywheelBand } : null
  const toCases = flywheelOutput === null ? undefined : backlogs.find(backlog => backlog.into === 'evals')
  const improvementY = (flywheelOutput?.span ?? layout.output).y

  return (
    <div className="overview-layers" style={{ height }}>
      <svg aria-hidden="true" className="overview-drawing" height={height} width={width}>
        {layout.bands.map(band => <path className="overview-band overview-band-flow" d={studioRiverBandPath(band)} key={band.key} />)}
        {scoreColumn?.bands.map(band => <path className={`overview-band overview-band-${band.tone}`} d={studioRiverBandPath(band)} key={band.key} />)}
        {scoreColumn !== null && scoreColumn.insightBand !== null && insight !== null && (
          <path className="overview-band overview-band-out overview-band-flow" d={studioRiverBandPath(scoreColumn.insightBand)} />
        )}
        {flywheelOutput !== null && flywheelOutput.band !== null && (
          <path className="overview-band overview-band-out overview-band-low" d={studioRiverBandPath(flywheelOutput.band)} />
        )}
      </svg>
      <svg aria-hidden="true" className="overview-drawing overview-drawing-moving" height={height} width={width}>
        <RiverStreaks flywheelDrawn={flywheelOutput !== null} layout={layout} room={skillRoom} />
      </svg>
      <svg className="overview-drawing overview-drawing-labels" height={height} width={width}>
        {headings.map(([x, text]) => <text className="overview-caption" key={x} x={x} y="28">{text}</text>)}
        <line className="overview-rule" x1={MARGIN_X} x2={width - MARGIN_X} y1="38.5" y2="38.5" />
        {layout.agents.map(agent => <RiverAgentLabel agent={agent} barX={columns.agent} key={agent.row.key} />)}
        {layout.agents.flatMap(agent => agent.skills).map(skill => (
          <RiverSkillLabel barX={columns.skill} key={skill.key} room={skillRoom} scored={scoreColumn !== null} skill={skill} />
        ))}
        {scoreColumn !== null && model.scores !== null && <RiverScoreLabels column={scoreColumn} scores={model.scores} />}
        {insightOutput !== null && <text className="overview-caption" x={columns.output} y={insightOutput.span.y - 10}>业务价值</text>}
        <text className="overview-caption" x={columns.output} y={improvementY - 10}>智能体优化</text>
        {flywheelOutput !== null && toCases?.movedText !== undefined && (
          <RiverCaseLink from={flywheelOutput.span.y + flywheelOutput.span.height} to={layout.output.y} toCases={toCases} x={columns.output} />
        )}
        {insightOutput !== null && (
          <RiverOutputBox figure={insightOutput.figure} name="业务洞察" span={insightOutput.span} width={layout.output.width} x={columns.output} />
        )}
        {flywheelOutput !== null && (
          <RiverOutputBox
            figure={flywheelOutput.figure}
            name="飞轮"
            span={flywheelOutput.span}
            warn={backlogs.some(backlog => studioFlywheelBacklogTone(backlog) !== 'clear')}
            width={layout.output.width}
            x={columns.output}
          />
        )}
        <RiverOutputBox figure={evalsFigure} name="评测" span={layout.output} width={layout.output.width} x={columns.output} />
      </svg>
    </div>
  )
}
