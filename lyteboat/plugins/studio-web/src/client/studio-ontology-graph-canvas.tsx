/**
 * The ontology page's graph. React Flow pans, zooms, and holds the nodes;
 * `layoutStudioOntologyGraph` computes where they sit. Hovering a box dims
 * everything it is not joined to; on the run tab the lines carry traffic bands
 * that open on a click.
 * @module @lyteboat/studio-web/client/studio-ontology-graph-canvas
 */

import {
  Background, BackgroundVariant, Panel, ReactFlow, ReactFlowProvider, useReactFlow, useViewportStore, ViewportPortal,
  type FitViewOptions, type NodeChangeset, type Viewport, type XYPosition,
} from '@xyflow/react'
import '@xyflow/react/dist/base.css'
import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import {
  layoutStudioOntologyGraph, STUDIO_ONTOLOGY_DOMAIN_RINGS, STUDIO_ONTOLOGY_EGO_RINGS, studioOntologyRoutePoint, rerouteStudioOntologyLines, type StudioOntologyBox,
  type StudioOntologyGraphLayout,
} from './studio-ontology-graph-layout.ts'
import { StudioOntologyGraphHills, StudioOntologyGraphVeil } from './studio-ontology-graph-hills.tsx'
import { StudioOntologyGraphHotLines, StudioOntologyGraphLines } from './studio-ontology-graph-lines.tsx'
import { studioOntologyBoxSize, StudioOntologyGraphNodeBox, type StudioOntologyFlowNode } from './studio-ontology-graph-node-box.tsx'
import { StudioOntologyGraphHotBands, StudioOntologyGraphTraffic, StudioOntologyGraphTrafficLabels } from './studio-ontology-graph-traffic.tsx'
import { studioOntologyGraphContent, type StudioOntologyGraphLine, type StudioOntologyIndex, type StudioOntologyScope } from './studio-ontology-graph-scope.ts'
import { studioOntologyTrafficBands, type StudioOntologyRunLines, type StudioOntologyTrafficBand } from './studio-ontology-run-traffic.ts'
import { STUDIO_ONTOLOGY_LINE_LEGEND } from './studio-ontology-vocabulary.ts'

const NODE_TYPES = { studioOntologyBox: StudioOntologyGraphNodeBox }
/** Set on the provider: set on `ReactFlow` it takes effect one step late, and the first fit is off by half a box. */
const NODE_ORIGIN: [number, number] = [0.5, 0.5]
const NO_RINGS: never[] = []
const NOT_DRAGGED: ReadonlyMap<string, XYPosition> = new Map()
const NO_BANDS: StudioOntologyTrafficBand[] = []
const SLIDE_MS = 300
/** A shaky click that moves less than 4 px is still a click. */
const DRAG_THRESHOLD = 4
/** The veil is at 1 and the hot lines at 2; see ontology.css. */
const LIT_Z_INDEX = 3
/** Leaves room on four sides for the legend, the buttons, and the attribution; the run tab has two rows on top. */
const FIT_OPTIONS: FitViewOptions = { maxZoom: 1, padding: { top: '56px', right: '24px', bottom: '56px', left: '24px' } }
const RUN_FIT_OPTIONS: FitViewOptions = { ...FIT_OPTIONS, padding: { top: '88px', right: '24px', bottom: '56px', left: '24px' } }

interface StudioOntologyGraphCanvasProps {
  index: StudioOntologyIndex
  scope: StudioOntologyScope
  /** The domain being read; a definition of another domain gets a dashed box. */
  domain: string
  selectedId: string | null
  onSelect: (nodeId: string) => void
  /** Whether the graph is fully expanded now; null when there is nothing more to expand. */
  expanded: boolean | null
  onToggleExpanded: () => void
  /** Only on the run tab. */
  traffic: StudioOntologyCanvasTraffic | null
}

interface StudioOntologyCanvasTraffic {
  runs: StudioOntologyRunLines
  pickedLineId: string | null
  /** Null for a click on the empty ground, or a second click on the open line. */
  onPickLine: (line: StudioOntologyGraphLine | null) => void
  toolbar: ReactNode
  /** The whole domain's counts at the top right; absent while a definition is selected or a line is open. */
  summary: ReactNode
}

export function StudioOntologyGraphCanvas(props: StudioOntologyGraphCanvasProps) {
  return <ReactFlowProvider nodeOrigin={NODE_ORIGIN}><StudioOntologyGraphStage {...props} /></ReactFlowProvider>
}

/** Whether part of a box lies outside the stage. Computed from the viewport, not measured on the page: on focus the browser scrolls the stage first, and React Flow scrolls it back. */
function outsideStage(box: StudioOntologyBox, stage: Element, { x, y, zoom }: Viewport): boolean {
  const reachX = (box.width / 2) * zoom
  const reachY = (box.height / 2) * zoom
  const centerX = box.x * zoom + x
  const centerY = box.y * zoom + y
  return centerX < reachX || centerX > stage.clientWidth - reachX || centerY < reachY || centerY > stage.clientHeight - reachY
}

function StudioOntologyGraphStage({
  index, scope, domain, selectedId, onSelect, expanded, onToggleExpanded, traffic,
}: StudioOntologyGraphCanvasProps) {
  const flow = useReactFlow()
  const [openPiles, setOpenPiles] = useState<ReadonlySet<string>>(new Set())
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [hoveredLineId, setHoveredLineId] = useState<string | null>(null)
  // After the pointer leaves, the lit boxes stay until the veil has faded, so the last one hovered is kept.
  const [litId, setLitId] = useState<string | null>(null)
  if (hoveredId && hoveredId !== litId) setLitId(hoveredId)

  const { content, layout: auto, nodes: autoNodes } = useMemo(() => {
    const drawn = studioOntologyGraphContent(index, scope, openPiles)
    const nodes = drawn.items.map((item): StudioOntologyFlowNode => {
      const foreign = item.type === 'definition' && item.node.domain !== domain
      const size = studioOntologyBoxSize(item, foreign)
      // Without `measured`, a drag swaps in a new box every frame, React Flow takes its size as 0 until measured, and the box jumps half its width.
      return { id: item.id, type: 'studioOntologyBox', position: { x: 0, y: 0 }, data: { item, foreign }, ...size, measured: size }
    })
    const sizes = new Map(nodes.map(node => [node.id, { width: node.width ?? 0, height: node.height ?? 0 }]))
    const layout = layoutStudioOntologyGraph(
      drawn, id => sizes.get(id) ?? { width: 0, height: 0 }, selectedId ? STUDIO_ONTOLOGY_EGO_RINGS : STUDIO_ONTOLOGY_DOMAIN_RINGS)
    for (const node of nodes) {
      const box = layout.boxes.get(node.id)
      if (box) node.position = { x: box.x, y: box.y }
    }
    return { content: drawn, layout, nodes }
  }, [index, scope, openPiles, domain, selectedId])

  const { nodes, layout, onNodesChange } = useDraggedBoxes(auto, autoNodes)

  const runs = traffic?.runs
  const bands = useMemo(() => runs ? studioOntologyTrafficBands(layout.routes, layout.boxes, runs) : NO_BANDS, [layout, runs])

  const hovering = hoveredId !== null && layout.boxes.has(hoveredId)
  // Dimming is one translucent veil over the whole graph, with the lit nodes and lines lifted above it. Changing each node's opacity stutters at a few hundred nodes.
  const shownNodes = useMemo(() => {
    const lit = new Set<string>()
    if (litId) {
      lit.add(litId)
      for (const line of content.lines) {
        if (line.source === litId) lit.add(line.target)
        if (line.target === litId) lit.add(line.source)
      }
    }
    return nodes.map(node => {
      const classes = [
        node.id === selectedId ? 'ontology-selected' : '', node.id === hoveredId ? 'ontology-hovered' : '',
      ].filter(Boolean).join(' ')
      if (lit.has(node.id)) return { ...node, className: classes, zIndex: LIT_Z_INDEX }
      return classes ? { ...node, className: classes } : node
    })
  }, [content, hoveredId, litId, nodes, selectedId])

  const fitted = useFitOnChange(auto, traffic ? RUN_FIT_OPTIONS : FIT_OPTIONS)
  // A change of graph redraws the whole line layer: it fades in once the boxes have slid into place, and does not fly with them.
  const sceneKey = [selectedId ?? domain, expanded, ...openPiles].join('|')

  function itemIdAt(event: MouseEvent | FocusEvent): string | null {
    const box = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-ontology-item]') : null
    return box?.dataset.ontologyItem ?? null
  }

  function lineIdAt(event: MouseEvent | FocusEvent | KeyboardEvent): string | null {
    const line = event.target instanceof Element ? event.target.closest('[data-ontology-line]') : null
    return line?.getAttribute('data-ontology-line') ?? null
  }

  function pickLine(lineId: string | null) {
    const picked = lineId === traffic?.pickedLineId ? undefined : content.lines.find(({ id }) => id === lineId)
    traffic?.onPickLine(picked ?? null)
  }

  function focusItem(event: FocusEvent<HTMLElement>) {
    if (!event.target.matches(':focus-visible')) return
    const id = itemIdAt(event)
    setHoveredId(id)
    const lineId = lineIdAt(event)
    const route = lineId ? layout.routes.find(({ line }) => line.id === lineId) : undefined
    const box = route ? { ...studioOntologyRoutePoint(route, 0.5), width: 0, height: 0 } : id ? layout.boxes.get(id) : undefined
    if (box && outsideStage(box, event.currentTarget, flow.getViewport())) {
      void flow.setCenter(box.x, box.y, { zoom: flow.getZoom(), duration: slideDuration() })
    }
  }

  function openItem(event: MouseEvent) {
    const id = itemIdAt(event)
    if (!id) {
      const onTools = event.target instanceof Element && event.target.closest('.react-flow__panel')
      if (!onTools) pickLine(lineIdAt(event))
      return
    }
    setHoveredId(null)
    if (index.nodes.has(id)) {
      onSelect(id)
      return
    }
    traffic?.onPickLine(null)
    setOpenPiles(current => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  function pickLineByKey(event: KeyboardEvent) {
    const lineId = lineIdAt(event)
    if (!lineId || (event.key !== 'Enter' && event.key !== ' ')) return
    event.preventDefault()
    pickLine(lineId)
  }

  function hover(event: MouseEvent) {
    setHoveredId(itemIdAt(event))
    setHoveredLineId(lineIdAt(event))
  }

  function leave() {
    setHoveredId(null)
    setHoveredLineId(null)
  }

  return (
    <div
      className={`ontology-stage ${hovering ? 'ontology-dimming' : ''}`}
      onBlur={() => setHoveredId(null)}
      onClick={openItem}
      onFocus={focusItem}
      onKeyDown={pickLineByKey}
      onMouseOut={leave}
      onMouseOver={hover}
    >
      <StudioOntologyGraphHills id="ontology-ground-hills" />
      {/* Before the graph, so Tab reaches the period first, then the boxes and lines. */}
      {traffic && <Panel className="ontology-run-tools" position="top-left">{traffic.toolbar}</Panel>}
      <ReactFlow
        disableKeyboardA11y
        elementsSelectable={false}
        maxZoom={1.5}
        minZoom={0.1}
        nodes={shownNodes}
        nodesConnectable={false}
        nodeDragThreshold={DRAG_THRESHOLD}
        nodesDraggable
        nodesFocusable={false}
        nodeTypes={NODE_TYPES}
        onMoveStart={fitted.onMoveStart}
        onNodesChange={onNodesChange}
      >
        <Background gap={16} size={1} variant={BackgroundVariant.Dots} />
        <ViewportPortal>
          {traffic && (
            <StudioOntologyGraphTraffic
              bands={bands} hoveredLineId={hoveredLineId} index={index} key={`bands ${sceneKey}`} pickedLineId={traffic.pickedLineId}
            />
          )}
          <StudioOntologyGraphLines key={`lines ${sceneKey}`} rings={selectedId ? layout.rings : NO_RINGS} routes={layout.routes} />
          <StudioOntologyGraphVeil />
          {traffic && <StudioOntologyGraphHotBands bands={bands} focusId={hovering ? hoveredId : null} />}
          <StudioOntologyGraphHotLines
            focusId={hovering ? hoveredId : selectedId} key={`hot ${sceneKey}`}
            pickedLineId={hovering ? null : traffic?.pickedLineId ?? null} routes={layout.routes}
          />
          {traffic && <StudioOntologyGraphTrafficLabels bands={bands} focusId={hovering ? hoveredId : null} key={`labels ${sceneKey}`} />}
        </ViewportPortal>
        {traffic?.summary && <Panel aria-label="领域的运行" className="ontology-run-summary" position="top-right" role="group">{traffic.summary}</Panel>}
        <Panel className="ontology-legend" position={traffic ? 'bottom-left' : 'top-left'}>
          {STUDIO_ONTOLOGY_LINE_LEGEND.map(({ line, label }) => (
            <span key={line}>
              <svg aria-hidden="true" className={`ontology-line ontology-line-${line}`} viewBox="0 0 24 8">
                <path className="ontology-line-path" d="M0 4h24" />
              </svg>
              {label}
            </span>
          ))}
        </Panel>
        {expanded !== null && (
          <Panel position="top-right">
            <button className="btn" onClick={onToggleExpanded} type="button">{expanded ? '只看两层' : '展开全部'}</button>
          </Panel>
        )}
        <StudioOntologyZoomButtons onFit={fitted.fit} />
      </ReactFlow>
    </div>
  )
}

function slideDuration(): number {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : SLIDE_MS
}

/** Dragged boxes count only in the current graph: a new graph brings a new `auto`, and everything returns to the computed layout. */
function useDraggedBoxes(auto: StudioOntologyGraphLayout, autoNodes: StudioOntologyFlowNode[]) {
  const [dragged, setDragged] = useState<{ auto: StudioOntologyGraphLayout; spots: ReadonlyMap<string, XYPosition> }>({ auto, spots: NOT_DRAGGED })
  const spots = dragged.auto === auto ? dragged.spots : NOT_DRAGGED

  const onNodesChange = useCallback((changes: NodeChangeset<StudioOntologyFlowNode>) => {
    const moves = changes.getByType('position').flatMap(({ id, position }) => position ? [[id, position] as const] : [])
    if (moves.length === 0) return
    setDragged(current => ({ auto, spots: new Map([...(current.auto === auto ? current.spots : NOT_DRAGGED), ...moves]) }))
  }, [auto])

  return useMemo(() => {
    if (spots.size === 0) return { nodes: autoNodes, layout: auto, onNodesChange }
    const boxes = new Map([...auto.boxes].map(([id, box]) => [id, { ...box, ...spots.get(id) }]))
    const nodes = autoNodes.map(node => ({ ...node, position: spots.get(node.id) ?? node.position }))
    return { nodes, layout: { ...auto, boxes, routes: rerouteStudioOntologyLines(auto.routes, boxes, spots) }, onNodesChange }
  }, [auto, autoNodes, onNodesChange, spots])
}

/** Fits the graph into the stage when the graph changes or the stage resizes; once panned or zoomed by hand, a resize leaves it alone. */
function useFitOnChange(layout: object, options: FitViewOptions) {
  const flow = useReactFlow()
  const width = useViewportStore(state => state.width)
  const height = useViewportStore(state => state.height)
  const fittedLayout = useRef<object | null>(null)
  const movedByHand = useRef(false)

  useEffect(() => {
    if (width === 0 || height === 0) return
    const first = fittedLayout.current === null
    if (fittedLayout.current !== layout) movedByHand.current = false
    else if (movedByHand.current) return
    fittedLayout.current = layout
    void flow.fitView({ ...options, duration: first ? 0 : slideDuration() })
  }, [flow, height, layout, options, width])

  return {
    onMoveStart: (event: globalThis.MouseEvent | TouchEvent | null) => { if (event) movedByHand.current = true },
    fit: () => {
      movedByHand.current = false
      void flow.fitView({ ...options, duration: slideDuration() })
    },
  }
}

function StudioOntologyZoomButtons({ onFit }: { onFit: () => void }) {
  const flow = useReactFlow()
  const buttons = [
    { label: '放大', shape: 'M8 3.5v9M3.5 8h9', run: () => void flow.zoomIn({ duration: slideDuration() / 2 }) },
    { label: '缩小', shape: 'M3.5 8h9', run: () => void flow.zoomOut({ duration: slideDuration() / 2 }) },
    { label: '全部放进屏幕', shape: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10', run: onFit },
  ]
  return (
    <Panel className="ontology-zoom" position="bottom-left">
      {buttons.map(({ label, shape, run }) => (
        <button aria-label={label} className="panel-icon-button" key={label} onClick={run} title={label} type="button">
          <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" viewBox="0 0 16 16">
            <path d={shape} />
          </svg>
        </button>
      ))}
    </Panel>
  )
}
