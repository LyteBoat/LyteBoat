/**
 * What a row of an agent's overview draws in its columns: bars, counts, a
 * line, or seconds. In wide columns a cell writes its number; in narrow ones
 * it draws a shape, and a hover says the number.
 * @module @lyteboat/studio-web/client/studio-agent-run-cells
 */

import type { ReactNode } from 'react'
import { studioRunLinePath, studioRunLineSegments, studioRunSeconds, type StudioRunColumn, type StudioRunColumns } from './studio-agent-run-layout.ts'
import type { StudioDrawingPoint } from './studio-drawing-curve.ts'
import { studioDrawingCount } from './studio-drawing-text.ts'

const BAR_MAX_WIDTH = 68
/** The room right of a bar for its number. */
const BAR_NUMBER_WIDTH = 28

/** A row's cells, drawn from the row's top `y` over its `height`. */
export type StudioRunCells = (y: number, height: number) => ReactNode

function StudioRunHint({ column, columnWidth, y, height, text }: { column: StudioRunColumn; columnWidth: number; y: number; height: number; text: string }) {
  return (
    <rect className="overview-hit" height={height} width={columnWidth} x={column.x} y={y}>
      <title>{`${column.name}：${text}`}</title>
    </rect>
  )
}

function StudioRunNoFigure({ column, y }: { column: StudioRunColumn; y: number }) {
  return <text className="overview-caption" textAnchor="middle" x={column.center} y={y}>·</text>
}

function StudioRunNumberedBar({ column, columnWidth, count, errored, most, middle }: { column: StudioRunColumn; columnWidth: number; count: number; errored: number; most: number; middle: number }) {
  if (count === 0) return <StudioRunNoFigure column={column} y={middle + 4} />
  const unit = Math.min(BAR_MAX_WIDTH, columnWidth - BAR_NUMBER_WIDTH) / most
  const width = Math.max(unit * count, 3)
  const left = column.center - Math.min(40, columnWidth / 2 - 2)
  return (
    <>
      <rect className="overview-bar run-bar" height="8" rx="1" width={width} x={left} y={middle - 4} />
      {errored > 0 && <rect className="overview-bar-low" height="8" rx="1" width={unit * errored} x={left} y={middle - 4} />}
      <text className="overview-caption" x={left + width + 6} y={middle + 4}>{studioDrawingCount(count)}</text>
    </>
  )
}

function StudioRunBarShape({ column, columnWidth, count, errored, most, y, height }: { column: StudioRunColumn; columnWidth: number; count: number; errored: number; most: number; y: number; height: number }) {
  const unit = (height - 10) / most
  const width = columnWidth / 2
  const x = column.center - width / 2
  const floor = y + height - 5
  return (
    <>
      <rect className="overview-bar run-bar" height={unit * count} width={width} x={x} y={floor - unit * count} />
      <rect className="overview-bar-low" height={unit * errored} width={width} x={x} y={floor - unit * errored} />
    </>
  )
}

/**
 * A bar per column, its errored part red.
 * @param counts - per column, as `errors`.
 * @param most - the largest count of the whole section, so its rows compare.
 * @param describe - what a hover says of a column.
 */
export function studioRunBarCells({ columns, columnWidth, numbered }: StudioRunColumns, counts: readonly number[], errors: readonly number[], most: number, describe: (count: number, errored: number) => string): StudioRunCells {
  return (y, height) => columns.map((column, index) => {
    const count = counts[index] ?? 0
    const errored = errors[index] ?? 0
    const bar = { column, columnWidth, count, errored, most }
    return (
      <g key={index}>
        {numbered ? <StudioRunNumberedBar {...bar} middle={y + height / 2} /> : count > 0 && <StudioRunBarShape {...bar} height={height} y={y} />}
        {count > 0 && <StudioRunHint column={column} columnWidth={columnWidth} height={height} text={describe(count, errored)} y={y} />}
      </g>
    )
  })
}

/** A number, or in narrow columns a dot, per column that has turns; `errored` makes them red. */
export function studioRunCountCells({ columns, columnWidth, numbered }: StudioRunColumns, counts: readonly number[], errored: boolean): StudioRunCells {
  return (y, height) => columns.map((column, index) => {
    const count = counts[index] ?? 0
    const middle = y + height / 2
    if (count === 0) return numbered && <StudioRunNoFigure column={column} key={index} y={middle + 4} />
    return (
      <g key={index}>
        {numbered
          ? <text className={errored ? 'overview-tool-errors' : 'overview-unit'} textAnchor="middle" x={column.center} y={middle + 5}>{studioDrawingCount(count)}</text>
          : <circle className={errored ? 'run-dot-errored' : 'run-dot'} cx={column.center} cy={middle} r={Math.min(2.5 + count / 2, 8)} />}
        <StudioRunHint column={column} columnWidth={columnWidth} height={height} text={`${String(count)} 轮`} y={y} />
      </g>
    )
  })
}

/** A line through the columns that have a figure (ms). */
export function studioRunLineCells({ columns, columnWidth, numbered }: StudioRunColumns, durations: readonly (number | null)[]): StudioRunCells {
  const most = Math.max(...durations.map(ms => ms ?? 0), 1)
  return (y, height) => {
    const points = columns.map((column, index) => {
      const ms = durations[index] ?? null
      const point: StudioDrawingPoint | null = ms === null ? null : [column.center, y + height - 8 - (ms / most) * (height - 30)]
      return { column, ms, point }
    })
    return (
      <>
        {studioRunLineSegments(points.map(({ point }) => point)).map((segment, index) => (
          segment.length > 1
            ? <path className="run-line" d={studioRunLinePath(segment)} key={index} />
            : segment.map(([x, middle]) => <circle className="run-line-point" cx={x} cy={middle} key={index} r="2" />)
        ))}
        {points.map(({ column, ms, point }, index) => point !== null && (
          <g key={index}>
            {numbered && <circle className="run-line-point" cx={point[0]} cy={point[1]} r="3" />}
            {numbered && <text className="overview-caption" textAnchor="middle" x={point[0]} y={point[1] - 8}>{studioRunSeconds(ms)}</text>}
            <StudioRunHint column={column} columnWidth={columnWidth} height={height} text={studioRunSeconds(ms)} y={y} />
          </g>
        ))}
      </>
    )
  }
}

/** Seconds per column. */
export function studioRunSecondsCells({ columns }: StudioRunColumns, durations: readonly (number | null)[]): StudioRunCells {
  return (y, height) => columns.map((column, index) => {
    const ms = durations[index] ?? null
    return (
      <text className={ms === null ? 'overview-caption' : 'overview-unit'} key={index} textAnchor="middle" x={column.center} y={y + height / 2 + 5}>
        {ms === null ? '·' : studioRunSeconds(ms)}
      </text>
    )
  })
}
