/**
 * The upper drawing of an agent's overview: a river as wide as its turns, the
 * errored ones red along the bed, and the boat at the latest day or hour. A
 * column links to the sessions of its day or hour.
 * @module @lyteboat/studio-web/client/studio-agent-run-river
 */

import { useId } from 'react'
import { Link } from 'react-router-dom'
import type { StudioAgentRunBucket, StudioAgentRunOverview } from '@lyteboat/contracts/studio'
import { STUDIO_RUN_RIVER_HEIGHT, STUDIO_RUN_RIVER_LEVEL, studioRunRiver, type StudioRunColumn, type StudioRunColumns } from './studio-agent-run-layout.ts'
import { StudioFlowStreaks } from './studio-drawing-flow-streaks.tsx'
import { StudioHillGradients, StudioHills, type StudioHill, type StudioHillLayer } from './studio-drawing-hills.tsx'
import { studioDrawingCount, studioDrawingTextWidth } from './studio-drawing-text.ts'
import { LyteboatMarkIcon } from './studio-icons.tsx'

const DESIGN_WIDTH = 1160
const RUN_HILLS: readonly { layer: StudioHillLayer; hills: readonly StudioHill[] }[] = [
  { layer: 'far', hills: [
    { x: 300, baseY: 146, height: 46, left: 140, right: 140, lean: 0 },
    { x: 840, baseY: 142, height: 44, left: 140, right: 140, lean: 0 },
  ] },
  { layer: 'main', hills: [{ x: 620, baseY: 146, height: 82, left: 100, right: 96, lean: -3 }] },
  { layer: 'mid', hills: [
    { x: 716, baseY: 146, height: 50, left: 74, right: 84, lean: 5 },
    { x: 1020, baseY: 142, height: 58, left: 76, right: 86, lean: 3 },
  ] },
]
const BOAT_SIZE = 32 * 1.3
const FIGURE_GAP = 42

/** A total written over the river. */
interface StudioRunTotal {
  value: number
  unit: string
  stuck?: boolean
}

function studioPlacedRunTotals(totals: readonly StudioRunTotal[]): (StudioRunTotal & { x: number })[] {
  let x = 24
  return totals.map((total) => {
    const placed = { ...total, x }
    x += studioDrawingTextWidth(studioDrawingCount(total.value), 20) + studioDrawingTextWidth(total.unit, 12) + FIGURE_GAP
    return placed
  })
}

function StudioRunColumnLink({ bucket, column, columnWidth, numbered, stretch, to }: {
  bucket: StudioAgentRunBucket
  column: StudioRunColumn
  columnWidth: number
  numbered: boolean
  stretch: { y: number; half: number }
  to: string
}) {
  const summary = `${column.name}，${String(bucket.turnCount)} 轮对话，${String(bucket.erroredCount)} 轮出错`
  return (
    <Link aria-label={summary} className="overview-link run-bucket" to={to}>
      <title>{summary}</title>
      <rect className="overview-hit" height={STUDIO_RUN_RIVER_HEIGHT - 84} width={columnWidth} x={column.x} y="80" />
      {numbered && (
        <text className="overview-value" textAnchor="middle" x={column.center} y={stretch.y + 4}>{studioDrawingCount(bucket.turnCount)}</text>
      )}
      {numbered && bucket.erroredCount > 0 && (
        <text className="overview-queue-text overview-tone-stuck" textAnchor="middle" x={column.center} y={stretch.y + stretch.half + 18}>
          {bucket.erroredCount} 轮
        </text>
      )}
      <StudioRunColumnLabel column={column} />
    </Link>
  )
}

function StudioRunColumnLabel({ column }: { column: StudioRunColumn }) {
  if (column.label === '') return null
  return <text className="overview-unit" textAnchor="middle" x={column.center} y={STUDIO_RUN_RIVER_HEIGHT - 14}>{column.label}</text>
}

/**
 * @param bucketTo - where a bucket's column links to.
 */
export function StudioAgentRunRiver({ overview, layout, bucketTo }: {
  overview: StudioAgentRunOverview
  layout: StudioRunColumns
  bucketTo(bucket: StudioAgentRunBucket): string
}) {
  const id = useId()
  const { buckets, totals } = overview
  const { width, columnWidth, columns, numbered } = layout
  const river = studioRunRiver(layout, buckets)
  const talked = totals.turnCount > 0
  const zoom = width / DESIGN_WIDTH
  const figures = studioPlacedRunTotals([
    { value: totals.turnCount, unit: '轮对话' },
    { value: totals.sessionCount, unit: '个会话' },
    { value: totals.userCount, unit: '个用户' },
    ...talked ? [{ value: totals.erroredCount, unit: '轮出错', stuck: totals.erroredCount > 0 }] : [],
  ])

  return (
    <svg className="overview-drawing" height={STUDIO_RUN_RIVER_HEIGHT} width={width}>
      <StudioHillGradients id={id} />
      {RUN_HILLS.map(({ layer, hills }) => (
        <StudioHills
          hills={hills.map(hill => ({ ...hill, x: hill.x * zoom, left: hill.left * zoom, right: hill.right * zoom }))}
          id={id}
          key={layer}
          layer={layer}
        />
      ))}
      <defs>
        <linearGradient gradientUnits="userSpaceOnUse" id={`${id}-fade`} x1={river.fadeFrom} x2={river.fadeTo}>
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
        <mask id={`${id}-mask`}><rect fill={`url(#${id}-fade)`} height={STUDIO_RUN_RIVER_HEIGHT} width={width} /></mask>
      </defs>
      <g mask={`url(#${id}-mask)`}>
        <path className="run-water" d={river.water} />
        {totals.erroredCount > 0 && <path className="run-water-errored" d={river.errored} />}
        <path className="overview-track overview-tone-clear" d={river.surface} />
      </g>
      {talked && (
        <StudioFlowStreaks className="overview-streak-calm" count={4} duration={14} length={20} path={river.current} />
      )}
      <path className="overview-track overview-tone-clear run-future" d={river.future} />
      <g transform={`translate(${river.boat.x.toFixed(1)} ${river.boat.y.toFixed(1)})`}>
        <g className="overview-boat-bob">
          {/* The mark's waterline is at (16, 25) of its 32-unit artboard. */}
          <LyteboatMarkIcon height={BOAT_SIZE} width={BOAT_SIZE} x={-BOAT_SIZE / 2} y={(-BOAT_SIZE * 25) / 32} />
        </g>
      </g>
      {figures.map(({ value, unit, stuck, x }) => (
        <text key={unit} x={x} y="38">
          <tspan className={`overview-value ${stuck === true ? 'run-errored' : ''}`}>{studioDrawingCount(value)}</tspan>
          <tspan className="overview-unit" dx="6">{unit}</tspan>
        </text>
      ))}
      <text className="overview-name" x="24" y={STUDIO_RUN_RIVER_LEVEL - 4}>对话</text>
      {totals.erroredCount > 0 && (
        <text className="overview-queue-text overview-tone-stuck" x="24" y={STUDIO_RUN_RIVER_LEVEL + 16}>出错</text>
      )}
      {buckets.map((bucket, index) => {
        const column = columns[index]
        const stretch = river.stretches[index]
        if (column === undefined) return null
        if (stretch === undefined || !talked) return <g key={bucket.startedAt}><StudioRunColumnLabel column={column} /></g>
        return <StudioRunColumnLink bucket={bucket} column={column} columnWidth={columnWidth} key={bucket.startedAt} numbered={numbered} stretch={stretch} to={bucketTo(bucket)} />
      })}
    </svg>
  )
}
