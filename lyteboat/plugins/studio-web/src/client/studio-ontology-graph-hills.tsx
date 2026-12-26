/**
 * The faint row of hills along the bottom of the graph's stage, and the veil
 * that covers the stage while a box is hovered. The hills do not pan or zoom
 * with the graph.
 * @module @lyteboat/studio-web/client/studio-ontology-graph-hills
 */

import { useViewport, useViewportStore } from '@xyflow/react'
import { memo } from 'react'
import { studioHillPoints, type StudioHill } from './studio-drawing-hills.tsx'
import { studioVoyageHills } from './studio-overview-voyage-hills.ts'

type StudioOntologyHillLayer = 'far' | 'mid' | 'near'

interface StudioOntologyHill {
  layer: StudioOntologyHillLayer
  /** Which hill of the overview gives the outline. */
  outline: StudioHill
  /** The center line, the width, and the height, in thousandths of the stage. */
  center: number
  width: number
  height: number
}

const PICTURE_SIZE = 1000

function overviewHill(layer: 'far' | 'main' | 'mid', position: number): StudioHill {
  const hill = studioVoyageHills(layer, PICTURE_SIZE)[position]
  if (hill === undefined) throw new Error(`studio-web: the overview has no ${layer} hill ${String(position)} for the ontology page to outline`)
  return hill
}

const WIDE = overviewHill('far', 0)
const LOW = overviewHill('main', 0)
const TALL = overviewHill('main', 1)
const STEEP = overviewHill('mid', 1)

/** From far to near; a later one covers an earlier one. */
const HILLS: StudioOntologyHill[] = [
  { layer: 'far', outline: WIDE, center: 200, width: 460, height: 160 },
  { layer: 'far', outline: WIDE, center: 780, width: 520, height: 190 },
  { layer: 'mid', outline: TALL, center: 60, width: 260, height: 300 },
  { layer: 'mid', outline: LOW, center: 500, width: 220, height: 170 },
  { layer: 'mid', outline: TALL, center: 930, width: 280, height: 340 },
  { layer: 'near', outline: STEEP, center: 170, width: 160, height: 150 },
  { layer: 'near', outline: LOW, center: 840, width: 150, height: 130 },
]

/** The share of the hill color at the summit; it halves further down and fades into the ground at the foot. No outline: it would read as one of the graph's lines. */
const HILL_PERCENTS: Record<StudioOntologyHillLayer, number> = { far: 5, mid: 8, near: 11 }
const HILL_LAYERS: StudioOntologyHillLayer[] = ['far', 'mid', 'near']

function hillPoints({ outline, center, width, height }: StudioOntologyHill): string {
  const scale = width / (outline.left + outline.right)
  const left = outline.left * scale
  return studioHillPoints({
    x: center - width / 2 + left, baseY: PICTURE_SIZE, height, left, right: outline.right * scale, lean: outline.lean * scale,
  })
}

const HILL_SHAPES = HILLS.map(hill => ({ layer: hill.layer, points: hillPoints(hill) }))

function hillColor(percent: number) {
  return { stopColor: `color-mix(in srgb, var(--ontology-hill) ${percent}%, var(--surface))` }
}

/** The page has two; `id` keeps their gradients apart. */
export const StudioOntologyGraphHills = memo(function StudioOntologyGraphHills({ id }: { id: string }) {
  return (
    <svg aria-hidden="true" className="ontology-hills" preserveAspectRatio="none" viewBox={`0 0 ${PICTURE_SIZE} ${PICTURE_SIZE}`}>
      <defs>
        {HILL_LAYERS.map(layer => (
          <linearGradient id={`${id}-${layer}`} key={layer} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" style={hillColor(HILL_PERCENTS[layer])} />
            <stop offset="0.5" style={hillColor(HILL_PERCENTS[layer] / 2)} />
            <stop offset="0.96" style={hillColor(0)} />
          </linearGradient>
        ))}
      </defs>
      {HILL_SHAPES.map(({ layer, points }) => (
        <polygon fill={`url(#${id}-${layer})`} key={points} points={points} />
      ))}
    </svg>
  )
})

/**
 * The veil of a hover. It draws the same ground and hills as the stage, so the hills do not fade under it.
 * It has to sit between the lines and the lit nodes, which only the layer that moves with the graph allows, so it undoes the pan and the zoom.
 */
export function StudioOntologyGraphVeil() {
  const { x, y, zoom } = useViewport()
  const width = useViewportStore(state => state.width)
  const height = useViewportStore(state => state.height)
  return (
    <div className="ontology-veil" style={{ width, height, transform: `scale(${1 / zoom}) translate(${-x}px, ${-y}px)` }}>
      <StudioOntologyGraphHills id="ontology-veil-hills" />
    </div>
  )
}
