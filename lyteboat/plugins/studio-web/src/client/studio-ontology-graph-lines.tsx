/**
 * The graph's lines and rings. A line cannot be clicked or dragged, so the
 * whole layer is one svg and not React Flow edges.
 * @module @lyteboat/studio-web/client/studio-ontology-graph-lines
 */

import { memo } from 'react'
import type { StudioOntologyRing, StudioOntologyRoute } from './studio-ontology-graph-layout.ts'
import { studioOntologyEdgeLabel, studioOntologyLineStyle } from './studio-ontology-vocabulary.ts'

function StudioOntologyGraphLinePath({ route }: { route: StudioOntologyRoute }) {
  return (
    <g className={`ontology-line ontology-line-${studioOntologyLineStyle(route.line.kind)}`}>
      <path className="ontology-line-path" d={route.path} />
      <path className="ontology-line-tip" d={route.tip} />
    </g>
  )
}

interface StudioOntologyGraphLinesProps {
  routes: StudioOntologyRoute[]
  /** Empty draws no ring. */
  rings: StudioOntologyRing[]
}

export const StudioOntologyGraphLines = memo(function StudioOntologyGraphLines({ routes, rings }: StudioOntologyGraphLinesProps) {
  return (
    <svg aria-hidden="true" className="ontology-lines" height="1" width="1">
      {rings.map((ring, index) => (
        <ellipse className="ontology-ring" key={index} rx={ring.rx} ry={ring.ry} />
      ))}
      {routes.map(route => <StudioOntologyGraphLinePath key={route.line.id} route={route} />)}
    </svg>
  )
})

interface StudioOntologyGraphHotLinesProps {
  routes: StudioOntologyRoute[]
  focusId: string | null
  /** The line open on the run tab. */
  pickedLineId: string | null
}

/** The lines joined to one definition and the open line, drawn again darker, with the edge's name. */
export const StudioOntologyGraphHotLines = memo(function StudioOntologyGraphHotLines({ routes, focusId, pickedLineId }: StudioOntologyGraphHotLinesProps) {
  const hot = routes.filter(({ line }) => line.source === focusId || line.target === focusId || line.id === pickedLineId)
  return (
    <svg aria-hidden="true" className="ontology-lines ontology-lines-hot" height="1" width="1">
      {hot.map(route => <StudioOntologyGraphLinePath key={route.line.id} route={route} />)}
      {hot.filter(route => route.labelled).map(route => (
        <text className="ontology-line-name" key={route.line.id} textAnchor="middle" x={route.labelX} y={route.labelY + 4}>
          {studioOntologyEdgeLabel(route.line.kind)}
        </text>
      ))}
    </svg>
  )
})
