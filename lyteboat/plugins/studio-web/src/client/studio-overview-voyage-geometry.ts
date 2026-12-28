/**
 * The river on the upper half of the overview, the ports on it, and the
 * boat's course. Drawn for a width of 1440; other widths stretch it sideways
 * only. A place on the river is a share of its length, from 0 to 1.
 * @module @lyteboat/studio-web/client/studio-overview-voyage-geometry
 */

import { studioDrawingCurve, type StudioDrawingPoint } from './studio-drawing-curve.ts'

/** The picture's height in px, at every width. */
export const STUDIO_VOYAGE_HEIGHT = 296

const DESIGN_WIDTH = 1440
const SAMPLES_PER_BEND = 30
/** Both ends lie behind the near hills, so the boat leaves and returns unseen. */
const RIVER_BENDS: readonly StudioDrawingPoint[] = [
  [110, 214], [230, 220], [400, 232], [580, 240], [740, 241], [846, 224], [874, 194], [834, 168], [740, 154], [650, 143],
  [610, 131], [630, 118], [720, 111], [840, 117], [960, 132], [1090, 132], [1200, 116], [1300, 106], [1336, 105],
]

/** The straight piece between two neighbouring points of the river, and the distances from its spring at both ends. */
interface StudioVoyageSpan {
  from: StudioDrawingPoint
  to: StudioDrawingPoint
  startsAt: number
  endsAt: number
}

/** A page that is a port on the river. */
export type StudioVoyagePortId = 'evals' | 'agents' | 'flywheel' | 'insight'

/** Where the ports lie, as shares of the river's length in the 1440 drawing: evaluated before release, on to the agents, then what went wrong in their conversations, and last what the conversations tell. */
const PORT_DESIGN_SHARES: Readonly<Record<StudioVoyagePortId, number>> = { evals: 0.116, agents: 0.536, flywheel: 0.791, insight: 0.872 }

/** A stretch of the river between two places, as shares of its length. */
export interface StudioVoyageStretch {
  from: number
  to: number
}

/** The river as spans short enough to read as a curve. */
export interface StudioVoyageRiver {
  spans: readonly StudioVoyageSpan[]
  length: number
}

/** Where a distance x of the 1440 drawing lies at `width`. */
export function studioVoyageX(x: number, width: number): number {
  return x * (width / DESIGN_WIDTH)
}

function riverThrough(points: readonly StudioDrawingPoint[]): StudioVoyageRiver {
  const spans: StudioVoyageSpan[] = []
  let length = 0
  let from: StudioDrawingPoint | undefined
  for (const to of points) {
    if (from !== undefined) {
      const startsAt = length
      length += Math.hypot(to[0] - from[0], to[1] - from[1])
      spans.push({ from, to, startsAt, endsAt: length })
    }
    from = to
  }
  return { spans, length }
}

const DESIGN_POINTS = studioDrawingCurve(RIVER_BENDS, SAMPLES_PER_BEND)
const DESIGN_RIVER = riverThrough(DESIGN_POINTS)

/** The river at `width`; every width has the same number of spans. */
export function studioVoyageRiver(width: number): StudioVoyageRiver {
  return riverThrough(DESIGN_POINTS.map(([x, y]) => [studioVoyageX(x, width), y]))
}

function spanOf(river: StudioVoyageRiver, index: number): StudioVoyageSpan {
  const span = river.spans[index]
  if (span === undefined) throw new Error(`studio overview: the river has no span ${String(index)}`)
  return span
}

/** The place at `share`, counted in spans: 12.5 is halfway along the span with index 12. */
function positionOf(river: StudioVoyageRiver, share: number): number {
  const distance = share * river.length
  const index = river.spans.findIndex(span => span.endsAt >= distance)
  const { startsAt, endsAt } = spanOf(river, index)
  return index + (distance - startsAt) / (endsAt - startsAt)
}

/** The span a position lies on, and how far along it; the river's end is the end of its last span. */
function placeAt(river: StudioVoyageRiver, position: number): { span: StudioVoyageSpan; part: number } {
  const index = Math.min(Math.floor(position), river.spans.length - 1)
  return { span: spanOf(river, index), part: position - index }
}

/**
 * Where a place of the 1440 drawing lies on `river`. Stretching sideways
 * lengthens the flat parts more than the bends, so shares shift with the width.
 */
export function studioVoyageShare(river: StudioVoyageRiver, designShare: number): number {
  const { span: { startsAt, endsAt }, part } = placeAt(river, positionOf(DESIGN_RIVER, designShare))
  return (startsAt + (endsAt - startsAt) * part) / river.length
}

/** The point at `share`; past an end, that end. */
export function studioVoyagePoint(river: StudioVoyageRiver, share: number): { x: number; y: number } {
  const { span: { from, to }, part } = placeAt(river, positionOf(river, Math.min(Math.max(share, 0), 1)))
  return { x: from[0] + (to[0] - from[0]) * part, y: from[1] + (to[1] - from[1]) * part }
}

/** Where a port lies on `river`: its share of the length, and the point. */
export function studioVoyagePortPlace(river: StudioVoyageRiver, portId: StudioVoyagePortId): { share: number; x: number; y: number } {
  const share = studioVoyageShare(river, PORT_DESIGN_SHARES[portId])
  return { share, ...studioVoyagePoint(river, share) }
}

/**
 * @param portShares - the ports' places, in the river's order.
 * @returns the river cut at every port: from its spring to the first, port to port, and from the last to its mouth.
 */
export function studioVoyageStretches(portShares: readonly number[]): StudioVoyageStretch[] {
  return [...portShares, 1].map((to, index) => ({ from: portShares[index - 1] ?? 0, to }))
}

/** The river from one share to another, as a path's `d`. */
export function studioVoyagePath(river: StudioVoyageRiver, from: number, to: number): string {
  const steps = Math.max(8, Math.round(((to - from) * river.length) / 3))
  const points = Array.from({ length: steps + 1 }, (_, index) => {
    const { x, y } = studioVoyagePoint(river, from + ((to - from) * index) / steps)
    return `${x.toFixed(1)} ${y.toFixed(1)}`
  })
  return `M${points.join('L')}`
}

/** 1 where the river runs right, -1 where it doubles back. */
function headingAt(river: StudioVoyageRiver, share: number): 1 | -1 {
  return studioVoyagePoint(river, share + 0.004).x >= studioVoyagePoint(river, share - 0.004).x ? 1 : -1
}

/** The nearer the bank, the lower on the picture and the larger the boat. */
function boatScaleAt(river: StudioVoyageRiver, share: number): number {
  return 0.46 + ((studioVoyagePoint(river, share).y - 104) / 135) * 0.5
}

/**
 * The boat's size and heading along the river, as the `overview-boat-size` and
 * `overview-boat-heading` keyframes nano/overview.css names. They follow the
 * river, whose curve depends on the width, so no stylesheet can hold them.
 */
export function studioBoatKeyframes(river: StudioVoyageRiver): string {
  const sizes = Array.from({ length: 49 }, (_, index) =>
    `${((index / 48) * 100).toFixed(2)}%{transform:scale(${boatScaleAt(river, index / 48).toFixed(3)})}`)
  const turns: string[] = []
  let heading = 0
  for (let step = 0; step <= 400; step += 1) {
    const next = headingAt(river, step / 400)
    if (next === heading) continue
    heading = next
    turns.push(`${(step / 4).toFixed(2)}%{transform:scaleX(${String(next)})}`)
  }
  return `@keyframes overview-boat-size{${sizes.join('')}}@keyframes overview-boat-heading{${turns.join('')}100%{transform:scaleX(${String(heading)})}}`
}
