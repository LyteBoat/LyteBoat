/**
 * How an agent's overview is laid out: the column of each day or hour, the
 * river over them, and the rows of the sections below. The two drawings share
 * the columns, which keeps a day's figures in one line from top to bottom.
 * @module @lyteboat/studio-web/client/studio-agent-run-layout
 */

import type { StudioAgentRunBucket, StudioAgentRunOverview } from '@lyteboat/contracts/studio'
import { studioDrawingCurve, type StudioDrawingPoint } from './studio-drawing-curve.ts'

const LABEL_WIDTH = 216
/** With the dock open the page is narrow, and the names give their room to the columns. */
const NARROW_LABEL_WIDTH = 168
const NARROW_WIDTH = 960
const RIGHT_WIDTH = 188
/** How far the three totals end from the right edge. */
const TOTAL_INSETS = [132, 74, 24] as const
const MAX_NUMBERED_DAYS = 7
/** Narrow columns name one in five days, or one in four hours. */
const DAY_LABEL_STEP = 5
const HOUR_LABEL_STEP = 4
/** 「12-16 周三」 does not fit a narrower column. */
const WEEKDAY_MIN_WIDTH = 72

export const STUDIO_RUN_RIVER_HEIGHT = 256
export const STUDIO_RUN_RIVER_LEVEL = 150
const RIVER_MAX_WIDTH = 60
const RIVER_MIN_HALF = 2
const RIVER_IDLE_HALF = 2.5
/** How far left of the first column the river comes in, and how far it flows past the last one. */
const RIVER_LEAD = 60
const RIVER_TAIL = 40
/** How far right of the last column's middle the boat stops; a number there needs more room. */
const BOAT_OFFSET = 6
const BOAT_OFFSET_BESIDE_NUMBER = 40
const RIVER_WOBBLE = [4, -2, 2, 6, 1, -3, 0] as const

const SECTION_GAP = 8
const SECTION_HEAD_HEIGHT = 39

/** A moment on the Studio's clock. */
export interface StudioRunMoment {
  /** `12-16`. */
  day: string
  /** `09:30`. */
  time: string
  /** `周三`. */
  weekday: string
}

/**
 * The clock the overview's moments are read on.
 * @param timeZone - the IANA zone the server counts its days in.
 * @returns a function from epoch ms to the moment there.
 */
export function studioRunClock(timeZone: string): (epochMs: number) => StudioRunMoment {
  const digits = new Intl.DateTimeFormat('en-CA', { timeZone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const weekday = new Intl.DateTimeFormat('zh-CN', { timeZone, weekday: 'short' })
  return (epochMs) => {
    const parts = new Map(digits.formatToParts(epochMs).map(({ type, value }) => [type, value]))
    const part = (type: Intl.DateTimeFormatPartTypes): string => parts.get(type) ?? ''
    return { day: `${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}`, weekday: weekday.format(epochMs) }
  }
}

/** One bucket's column. */
export interface StudioRunColumn {
  /** The left edge and the middle, px. */
  x: number
  center: number
  /** What a hover and a screen reader call it. */
  name: string
  /** What is written under the river; empty for a column that stays unnamed. */
  label: string
}

/** The columns both drawings use. */
export interface StudioRunColumns {
  width: number
  /** Where the first column starts. */
  left: number
  columnWidth: number
  columns: StudioRunColumn[]
  /** The columns are wide enough for numbers; else they show shapes, and a hover the numbers. */
  numbered: boolean
  /** Today or this hour; the river does not reach the columns after it. */
  latest: { index: number; x: number; center: number }
  /** Where the totals end, left to right. */
  totalXs: [number, number, number]
}

/**
 * @param overview - its buckets become the columns; at least one.
 * @param width - the drawing's width, px.
 * @param now - the moment the figures were read, epoch ms.
 * @param clock - the Studio's clock ({@link studioRunClock}).
 */
export function studioRunColumns({ bucketUnit, buckets }: Pick<StudioAgentRunOverview, 'bucketUnit' | 'buckets'>, width: number, now: number, clock: (epochMs: number) => StudioRunMoment): StudioRunColumns {
  const count = buckets.length
  const left = width < NARROW_WIDTH ? NARROW_LABEL_WIDTH : LABEL_WIDTH
  const columnWidth = (width - left - RIGHT_WIDTH) / count
  const numbered = bucketUnit === 'day' && count <= MAX_NUMBERED_DAYS
  const at = (index: number): { x: number; center: number } => ({ x: left + columnWidth * index, center: left + columnWidth * (index + 0.5) })
  const nameOf = ({ startedAt }: StudioAgentRunBucket): string => {
    const { day, time, weekday } = clock(startedAt)
    if (bucketUnit === 'hour') return time
    return numbered && columnWidth >= WEEKDAY_MIN_WIDTH ? `${day} ${weekday}` : day
  }
  const isLabeled = (index: number): boolean => numbered
    || (bucketUnit === 'hour' ? index % HOUR_LABEL_STEP === 0 : (count - 1 - index) % DAY_LABEL_STEP === 0)
  const latestIndex = Math.max(buckets.filter(bucket => bucket.startedAt <= now).length - 1, 0)
  const [first, second, third] = TOTAL_INSETS
  return {
    width,
    left,
    columnWidth,
    columns: buckets.map((bucket, index) => {
      const name = nameOf(bucket)
      return { ...at(index), name, label: isLabeled(index) ? name : '' }
    }),
    numbered,
    latest: { index: latestIndex, ...at(latestIndex) },
    totalXs: [width - first, width - second, width - third],
  }
}

/** The path through `points`. */
export function studioRunLinePath(points: readonly StudioDrawingPoint[]): string {
  return `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`
}

/** The river: paths, and where the boat and the numbers go. */
export interface StudioRunRiver {
  water: string
  errored: string
  surface: string
  /** The streaks' way, just under the surface. */
  current: string
  future: string
  boat: { x: number; y: number }
  /** The river's middle and half width at each column it has reached. */
  stretches: { y: number; half: number }[]
  fadeFrom: number
  fadeTo: number
}

/**
 * The river over `layout`: as wide as the turns of each bucket, with the errored ones along its bed.
 * @param layout - the columns.
 * @param buckets - the buckets the columns were made of.
 */
export function studioRunRiver({ width, left, columns, numbered, latest, totalXs }: StudioRunColumns, buckets: readonly StudioAgentRunBucket[]): StudioRunRiver {
  const flowed = buckets.slice(0, latest.index + 1)
  const most = Math.max(...flowed.map(bucket => bucket.turnCount))
  const scale = most > 0 ? RIVER_MAX_WIDTH / most : 0
  const stretches = flowed.map((bucket, index) => ({
    y: STUDIO_RUN_RIVER_LEVEL + (RIVER_WOBBLE[(numbered ? index : Math.floor(index / 5)) % RIVER_WOBBLE.length] ?? 0),
    half: most > 0 ? Math.max(bucket.turnCount * scale / 2, RIVER_MIN_HALF) : RIVER_IDLE_HALF,
    errored: bucket.erroredCount * scale,
  }))
  const bends = [
    { x: left - RIVER_LEAD, y: STUDIO_RUN_RIVER_LEVEL + 4, half: 5, errored: 0 },
    ...stretches.map((stretch, index) => ({ x: columns[index]?.center ?? left, ...stretch })),
  ]
  const samples = numbered ? 30 : 8
  const end = Math.min(latest.center + RIVER_TAIL, width - RIGHT_WIDTH)
  // Each edge runs level from the last bend to the river's end.
  const edge = (offset: (bend: typeof bends[number]) => number): { curve: StudioDrawingPoint[]; endY: number } => {
    const curve = studioDrawingCurve(bends.map(bend => [bend.x, bend.y + offset(bend)]), samples)
    const endY = curve.at(-1)?.[1] ?? STUDIO_RUN_RIVER_LEVEL
    return { curve: [...curve, [end, endY]], endY }
  }
  const top = edge(bend => -bend.half)
  const bed = edge(bend => bend.half).curve.toReversed()
  const body = (upper: readonly StudioDrawingPoint[]): string => `${studioRunLinePath([...upper, ...bed])}Z`
  return {
    water: body(top.curve),
    errored: body(edge(bend => bend.half - bend.errored).curve),
    surface: studioRunLinePath(top.curve),
    current: studioRunLinePath(top.curve.slice(samples).map(([x, y]) => [x, y + 7])),
    future: `M${String(end)} ${String(top.endY)}C${String(end + 50)} ${String(top.endY)} ${String(end + 60)} ${String(STUDIO_RUN_RIVER_LEVEL - 10)} ${String(Math.max(width, totalXs[2]))} ${String(STUDIO_RUN_RIVER_LEVEL - 14)}`,
    boat: { x: latest.center + (numbered ? BOAT_OFFSET_BESIDE_NUMBER : BOAT_OFFSET), y: top.endY },
    stretches,
    fadeFrom: left - RIVER_LEAD,
    fadeTo: left + 40,
  }
}

/** The runs of points between the buckets without a figure: a gap breaks the line instead of being bridged. */
export function studioRunLineSegments(points: readonly (StudioDrawingPoint | null)[]): StudioDrawingPoint[][] {
  const segments: StudioDrawingPoint[][] = []
  let segment: StudioDrawingPoint[] = []
  for (const point of points) {
    if (point === null) {
      segment = []
      continue
    }
    if (segment.length === 0) segments.push(segment)
    segment.push(point)
  }
  return segments
}

/** `4.2 秒`; `—` for none. */
export function studioRunSeconds(ms: number | null): string {
  return ms === null ? '—' : `${(ms / 1000).toFixed(1)} 秒`
}

/** A section with where it and each of its rows start, px from the drawing's top. */
interface StudioPlacedRunSection<Section, Row> {
  section: Section
  y: number
  rows: { row: Row; y: number }[]
}

/**
 * Stack the sections, each a head over rows of their own heights.
 * @returns the sections in place, and the height they take together.
 */
export function placeStudioRunSections<Row extends { height: number }, Section extends { rows: readonly Row[] }>(sections: readonly (Section & { rows: readonly Row[] })[]): { placed: StudioPlacedRunSection<Section, Row>[]; height: number } {
  const placed: StudioPlacedRunSection<Section, Row>[] = []
  let height = 0
  for (const section of sections) {
    const y = placed.length > 0 ? height + SECTION_GAP : 0
    height = y + SECTION_HEAD_HEIGHT
    const rows: { row: Row; y: number }[] = []
    for (const row of section.rows) {
      rows.push({ row, y: height })
      height += row.height
    }
    placed.push({ section, y, rows })
  }
  return { placed, height }
}
