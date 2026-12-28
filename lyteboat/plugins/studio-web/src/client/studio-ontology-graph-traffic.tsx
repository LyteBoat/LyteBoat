/**
 * The run tab's bands under the lines and the text on them. A walked line's
 * band can be clicked and reached with Tab, and opening it shows that line's
 * counts; an idle line's band is only drawn.
 * @module @lyteboat/studio-web/client/studio-ontology-graph-traffic
 */

import { memo } from 'react'
import { useViewport } from '@xyflow/react'
import type { StudioOntologyIndex } from './studio-ontology-graph-scope.ts'
import { STUDIO_ONTOLOGY_TRAFFIC_LEGEND, type StudioOntologyTrafficBand } from './studio-ontology-run-traffic.ts'
import { studioOntologyEdgeLabel } from './studio-ontology-vocabulary.ts'

/** How far the clickable reach extends past the band on each side; it is at least 24 wide. */
const REACH_MARGIN = 7
const MIN_REACH = 24
/** The smallest the text on a line shrinks to when the graph zooms out, so the numbers stay readable. */
const MIN_LABEL_SCALE = 0.9

interface StudioOntologyGraphTrafficProps {
  index: StudioOntologyIndex
  bands: StudioOntologyTrafficBand[]
  pickedLineId: string | null
  /** The pointer is on a band or its text. */
  hoveredLineId: string | null
}

function bandName(index: StudioOntologyIndex, { line, state, label }: StudioOntologyTrafficBand): string {
  const ends = [line.source, line.target].map(id => index.nodes.get(id)?.label ?? '一堆').join(` ${studioOntologyEdgeLabel(line.kind)} `)
  return [ends, STUDIO_ONTOLOGY_TRAFFIC_LEGEND.find(entry => entry.state === state)?.label, label?.text].filter(Boolean).join('，')
}

export const StudioOntologyGraphTraffic = memo(function StudioOntologyGraphTraffic({ index, bands, pickedLineId, hoveredLineId }: StudioOntologyGraphTrafficProps) {
  return (
    <svg className="ontology-lines" height="1" width="1">
      {bands.map(band => band.state === 'idle' ? (
        <g className="ontology-band ontology-band-idle" key={band.line.id}>
          <path className="ontology-band-road" d={band.path} strokeWidth={band.width} />
        </g>
      ) : (
        <g
          aria-label={bandName(index, band)} aria-pressed={band.line.id === pickedLineId}
          className={`ontology-band ontology-band-${band.state} ${band.line.id === hoveredLineId ? 'ontology-band-hovered' : ''}`}
          data-ontology-line={band.line.id} key={band.line.id} role="button" tabIndex={0}
        >
          <path className="ontology-band-reach" d={band.path} strokeWidth={Math.max(MIN_REACH, band.width + REACH_MARGIN * 2)} />
          <path className="ontology-band-halo" d={band.path} strokeWidth={band.width + 6} />
          <path className="ontology-band-road" d={band.path} strokeWidth={band.width} />
        </g>
      ))}
    </svg>
  )
})

/** While a definition is hovered, the bands joined to it are drawn above the veil with the hot lines. */
export const StudioOntologyGraphHotBands = memo(function StudioOntologyGraphHotBands({ bands, focusId }: { bands: StudioOntologyTrafficBand[]; focusId: string | null }) {
  return (
    <svg aria-hidden="true" className="ontology-lines ontology-lines-hot" height="1" width="1">
      {bands.filter(({ line }) => line.source === focusId || line.target === focusId).map(band => (
        <g className={`ontology-band ontology-band-${band.state}`} key={band.line.id}>
          <path className="ontology-band-road" d={band.path} strokeWidth={band.width} />
        </g>
      ))}
    </svg>
  )
})

export const StudioOntologyGraphTrafficLabels = memo(function StudioOntologyGraphTrafficLabels({ bands, focusId }: { bands: StudioOntologyTrafficBand[]; focusId: string | null }) {
  const enlarged = Math.max(1, MIN_LABEL_SCALE / useViewport().zoom)
  return bands.map(({ line, state, label }) => label && (
    <span
      aria-hidden="true"
      className={`badge ${state === 'broken' ? 'err' : 'warn'} ontology-band-label ${line.source === focusId || line.target === focusId ? 'ontology-band-label-hot' : ''}`}
      data-ontology-line={line.id}
      key={line.id}
      style={{ left: label.x, top: label.y, transform: `translate(-50%, -50%) scale(${enlarged})` }}
    >
      {label.text}
    </span>
  ))
})
