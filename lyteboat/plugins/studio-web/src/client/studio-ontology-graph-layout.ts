/**
 * The graph's layout: the center stays, everything else goes on rings around
 * it. The order on a ring follows the lines, and d3-force evens out the
 * spacing. Lines are quadratic curves from box edge to box edge.
 * @module @lyteboat/studio-web/client/studio-ontology-graph-layout
 */

import { forceManyBody, forceSimulation, type Force, type SimulationNodeDatum } from 'd3-force'
import type { StudioOntologyGraphContent, StudioOntologyGraphLine } from './studio-ontology-graph-scope.ts'

export interface StudioOntologyBoxSize {
  width: number
  height: number
}

export interface StudioOntologyBox extends StudioOntologyBoxSize {
  x: number
  y: number
}

export interface StudioOntologyRing {
  rx: number
  ry: number
}

export interface StudioOntologyRoute {
  line: StudioOntologyGraphLine
  /** The quadratic curve's start, control point, and end. */
  curve: [startX: number, startY: number, controlX: number, controlY: number, endX: number, endY: number]
  bend: number
  path: string
  tip: string
  labelX: number
  labelY: number
  /** False when the line is too short for the text or the text would sit on a box: the edge's name is then not drawn. */
  labelled: boolean
}

export interface StudioOntologyGraphLayout {
  boxes: Map<string, StudioOntologyBox>
  rings: StudioOntologyRing[]
  routes: StudioOntologyRoute[]
}

/** The first ring's size, the gap between neighbouring rings, and how much a ring grows each time it does not fit. */
interface StudioOntologyRingPlan {
  first: StudioOntologyRing
  gap: StudioOntologyRing
  grow: StudioOntologyRing
}

/** A domain's whole graph fills the middle and the right, so its rings are wide; a selected definition leaves the right to the detail panel, so its rings are tall. */
export const STUDIO_ONTOLOGY_DOMAIN_RINGS: StudioOntologyRingPlan = {
  first: { rx: 316, ry: 204 }, gap: { rx: 152, ry: 116 }, grow: { rx: 12, ry: 8 },
}
export const STUDIO_ONTOLOGY_EGO_RINGS: StudioOntologyRingPlan = {
  first: { rx: 172, ry: 136 }, gap: { rx: 104, ry: 156 }, grow: { rx: 8, ry: 12 },
}

const BOX_PAD = 20
/** Two joined boxes stay further apart, so the line shows and the edge's name fits. */
const LINKED_BOX_PAD = 72
const SIMULATION_TICKS = 120
const SPREAD_ROUNDS = 300
const LINE_CLEARANCE = 4
const TIP_LENGTH = 7
const TIP_HALF_WIDTH = 3.5
const MIN_LABELLED_LENGTH = 84
const LABEL_SIZE = { width: 40, height: 16 }
/** How far a line bends: the control point is off by a tenth of the line's length; several lines between one pair bend a little more each. */
const LINE_BEND = 0.1

type StudioOntologyRingNode = Omit<SimulationNodeDatum, 'x' | 'y'> & StudioOntologyBox & {
  id: string
  depth: number
  angle: number
}

type StudioOntologyLinked = (a: string, b: string) => boolean

/** Two boxes must not overlap: they are pushed apart along the direction of the smaller overlap. d3-force's own collision knows circles only. */
function boxCollision(linked: StudioOntologyLinked): Force<StudioOntologyRingNode, undefined> {
  let nodes: StudioOntologyRingNode[] = []
  const force = () => {
    for (const [index, node] of nodes.entries()) {
      for (const other of nodes.slice(index + 1)) pushApart(node, other, linked)
    }
  }
  force.initialize = (next: StudioOntologyRingNode[]) => { nodes = next }
  return force
}

function pushApart(a: StudioOntologyRingNode, b: StudioOntologyRingNode, linked: StudioOntologyLinked) {
  const aFixed = a.fx != null
  const bFixed = b.fx != null
  if (aFixed && bFixed) return
  const dx = b.x - a.x
  const dy = b.y - a.y
  const gapX = Math.abs(dx) - (a.width + b.width) / 2
  const gapY = Math.abs(dy) - (a.height + b.height) / 2
  // Nearly every pair is far enough apart; ruling those out before asking whether the two are joined matters, because at a few hundred boxes that lookup costs more than the push.
  if (gapX >= LINKED_BOX_PAD || gapY >= LINKED_BOX_PAD) return
  const pad = linked(a.id, b.id) ? LINKED_BOX_PAD : BOX_PAD
  const overlapX = pad - gapX
  const overlapY = pad - gapY
  if (overlapX <= 0 || overlapY <= 0) return
  const share = aFixed ? 0 : bFixed ? 1 : 0.5
  if (overlapX < overlapY) {
    const step = (Math.sign(dx) || 1) * overlapX
    a.x -= step * share
    b.x += step * (1 - share)
  } else {
    const step = (Math.sign(dy) || 1) * overlapY
    a.y -= step * share
    b.y += step * (1 - share)
  }
}

/** Pulls the nodes not yet fixed back to their ring. */
function ringPull(ring: StudioOntologyRing): Force<StudioOntologyRingNode, undefined> {
  let nodes: StudioOntologyRingNode[] = []
  const force = (alpha: number) => {
    for (const node of nodes) {
      if (node.fx != null) continue
      const angle = Math.atan2(node.y / ring.ry, node.x / ring.rx)
      node.vx = (node.vx ?? 0) + (ring.rx * Math.cos(angle) - node.x) * 0.9 * alpha
      node.vy = (node.vy ?? 0) + (ring.ry * Math.sin(angle) - node.y) * 0.9 * alpha
    }
  }
  force.initialize = (next: StudioOntologyRingNode[]) => { nodes = next }
  return force
}

function placeOnRing(node: StudioOntologyRingNode, ring: StudioOntologyRing) {
  node.x = ring.rx * Math.cos(node.angle)
  node.y = ring.ry * Math.sin(node.angle)
}

/** How much of the ring a box takes along it: its width at the ring's top and bottom, its height at the sides. */
function extentAlongRing(node: StudioOntologyRingNode, ring: StudioOntologyRing): number {
  const tx = ring.rx * Math.sin(node.angle)
  const ty = ring.ry * Math.cos(node.angle)
  return (node.width * Math.abs(tx) + node.height * Math.abs(ty)) / (Math.hypot(tx, ty) || 1)
}

/** The free length between each two neighbouring boxes; negative means they overlap. */
function ringSlacks(nodes: StudioOntologyRingNode[], ring: StudioOntologyRing): number[] {
  for (const node of nodes) placeOnRing(node, ring)
  const extents = nodes.map(node => extentAlongRing(node, ring))
  return nodes.map((node, index) => {
    const following = (index + 1) % nodes.length
    const next = nodes[following] ?? node
    return Math.hypot(next.x - node.x, next.y - node.y) - ((extents[index] ?? 0) + (extents[following] ?? 0)) / 2
  })
}

function spaceEvenly(nodes: StudioOntologyRingNode[]) {
  const offset = nodes.length % 2 ? 0 : Math.PI / nodes.length
  nodes.forEach((node, index) => { node.angle = -Math.PI / 2 + offset + (2 * Math.PI * index) / nodes.length })
}

/** Moves the angles until the free length between neighbours is equal. Equal angles would crowd the top and bottom of an ellipse. */
function balanceRing(nodes: StudioOntologyRingNode[], ring: StudioOntologyRing) {
  const rate = 0.12 / Math.max(ring.rx, ring.ry)
  for (let round = 0; round < SPREAD_ROUNDS; round += 1) {
    const slacks = ringSlacks(nodes, ring)
    nodes.forEach((node, index) => {
      node.angle += rate * ((slacks[index] ?? 0) - (slacks[(index + nodes.length - 1) % nodes.length] ?? 0))
    })
  }
  ringSlacks(nodes, ring)
}

function growRingToFit(nodes: StudioOntologyRingNode[], start: StudioOntologyRing, grow: StudioOntologyRing): StudioOntologyRing {
  const ring = { ...start }
  if (nodes.length < 3) return ring
  spaceEvenly(nodes)
  const needed = nodes.length * BOX_PAD
  while (ringSlacks(nodes, ring).reduce((sum, slack) => sum + slack, 0) < needed) {
    ring.rx += grow.rx
    ring.ry += grow.ry
  }
  return ring
}

/** Joined nodes sit next to each other, so fewer lines cross. */
function chainByLines(nodes: StudioOntologyRingNode[], linked: StudioOntologyLinked): StudioOntologyRingNode[] {
  const rest = [...nodes]
  const chain = rest.splice(0, 1)
  const reached = new Set<string>()
  while (rest.length > 0) {
    const lastId = chain.at(-1)?.id ?? ''
    let next = -1
    rest.forEach((node, index) => {
      if (!linked(node.id, lastId)) return
      reached.add(node.id)
      if (next < 0) next = index
    })
    if (next < 0) next = rest.findIndex(node => reached.has(node.id))
    chain.push(...rest.splice(Math.max(next, 0), 1))
  }
  return chain
}

/** A node of an outer ring faces the inner-ring nodes it is joined to; one joined to none goes to the lower left. */
function aimAtInnerRing(
  nodes: StudioOntologyRingNode[], inner: StudioOntologyRingNode[], linked: StudioOntologyLinked,
): StudioOntologyRingNode[] {
  nodes.forEach((node, index) => {
    const near = inner.filter(other => linked(node.id, other.id))
    node.angle = near.length > 0
      ? Math.atan2(
        near.reduce((sum, other) => sum + Math.sin(other.angle), 0),
        near.reduce((sum, other) => sum + Math.cos(other.angle), 0),
      ) + index * 0.01
      : Math.PI * 0.8 + index * 0.2
  })
  const turn = (angle: number) => ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  return [...nodes].sort((a, b) => turn(a.angle) - turn(b.angle))
}

function settleRing(ringNodes: StudioOntologyRingNode[], placed: StudioOntologyRingNode[], ring: StudioOntologyRing, linked: StudioOntologyLinked) {
  const simulation = forceSimulation<StudioOntologyRingNode>([...placed, ...ringNodes])
    .alphaDecay(1 - 0.001 ** (1 / SIMULATION_TICKS))
    .force('charge', forceManyBody<StudioOntologyRingNode>().strength(-500).distanceMax(320))
    .force('ring', ringPull(ring))
    .force('collide', boxCollision(linked))
    .stop()
  simulation.tick(SIMULATION_TICKS)
}

function boxesOverlap(a: StudioOntologyBox, b: StudioOntologyBox): boolean {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2
}

function anyOverlap(ringNodes: StudioOntologyRingNode[], placed: StudioOntologyRingNode[]): boolean {
  return ringNodes.some((node, index) =>
    placed.some(other => boxesOverlap(node, other)) || ringNodes.some((other, at) => at > index && boxesOverlap(node, other)))
}

function widest(nodes: StudioOntologyRingNode[]): number {
  return Math.max(...nodes.map(node => node.width))
}

function placeRings(
  nodes: StudioOntologyRingNode[], linked: StudioOntologyLinked, plan: StudioOntologyRingPlan,
): StudioOntologyRing[] {
  const rings: StudioOntologyRing[] = []
  const placed = nodes.filter(node => node.depth === 0)
  let inner = placed.slice()
  const deepest = Math.max(0, ...nodes.map(node => node.depth))
  for (let depth = 1; depth <= deepest; depth += 1) {
    const ringNodes = nodes.filter(node => node.depth === depth)
    if (ringNodes.length === 0) continue
    const previous = rings[rings.length - 1]
    const start = previous
      ? { rx: previous.rx + plan.gap.rx, ry: previous.ry + plan.gap.ry }
      : plan.first
    let ring = growRingToFit(ringNodes, start, plan.grow)
    let order: StudioOntologyRingNode[]
    if (previous) {
      order = aimAtInnerRing(ringNodes, inner, linked)
      for (const node of ringNodes) placeOnRing(node, ring)
    } else {
      order = chainByLines(ringNodes, linked)
      spaceEvenly(order)
      balanceRing(order, ring)
    }
    settleRing(ringNodes, placed, ring, linked)
    if (anyOverlap(ringNodes, placed)) {
      // Too crowded to push apart: stop following the lines' directions, widen the ring until it clears the inner one, and space the boxes evenly along it.
      if (previous) {
        const clear = { rx: previous.rx + (widest(inner) + widest(ringNodes)) / 2 + BOX_PAD, ry: ring.ry }
        ring = growRingToFit(ringNodes, { rx: Math.max(ring.rx, clear.rx), ry: ring.ry }, plan.grow)
      }
      spaceEvenly(order)
      balanceRing(order, ring)
      while (anyOverlap(ringNodes, placed)) {
        ring = { rx: ring.rx + plan.grow.rx, ry: ring.ry + plan.grow.ry }
        balanceRing(order, ring)
      }
    }
    for (const node of ringNodes) {
      node.angle = Math.atan2(node.y / ring.ry, node.x / ring.rx)
      node.fx = node.x
      node.fy = node.y
    }
    placed.push(...ringNodes)
    rings.push(ring)
    inner = ringNodes
  }
  return rings
}

/** From a box's center toward a point, up to 4 px outside the box's edge. */
function boxExit(box: StudioOntologyBox, towardX: number, towardY: number): [number, number] {
  const dx = towardX - box.x
  const dy = towardY - box.y
  const reach = Math.min(
    dx ? (box.width / 2 + LINE_CLEARANCE) / Math.abs(dx) : Infinity,
    dy ? (box.height / 2 + LINE_CLEARANCE) / Math.abs(dy) : Infinity,
  )
  return Number.isFinite(reach) ? [box.x + dx * reach, box.y + dy * reach] : [box.x, box.y]
}

function routeLine(
  line: StudioOntologyGraphLine, from: StudioOntologyBox, to: StudioOntologyBox, bend: number, boxes: Map<string, StudioOntologyBox>,
): StudioOntologyRoute {
  const controlX = (from.x + to.x) / 2 - (to.y - from.y) * bend
  const controlY = (from.y + to.y) / 2 + (to.x - from.x) * bend
  const [startX, startY] = boxExit(from, controlX, controlY)
  const [endX, endY] = boxExit(to, controlX, controlY)
  const length = Math.hypot(endX - controlX, endY - controlY) || 1
  const ux = (endX - controlX) / length
  const uy = (endY - controlY) / length
  const baseX = endX - ux * TIP_LENGTH
  const baseY = endY - uy * TIP_LENGTH
  const at = (value: number) => value.toFixed(1)
  const label = { x: (startX + 2 * controlX + endX) / 4, y: (startY + 2 * controlY + endY) / 4, ...LABEL_SIZE }
  return {
    line,
    curve: [startX, startY, controlX, controlY, endX, endY],
    bend,
    path: `M${at(startX)} ${at(startY)}Q${at(controlX)} ${at(controlY)} ${at(baseX)} ${at(baseY)}`,
    tip: `M${at(endX)} ${at(endY)}`
      + `L${at(baseX - uy * TIP_HALF_WIDTH)} ${at(baseY + ux * TIP_HALF_WIDTH)}`
      + `L${at(baseX + uy * TIP_HALF_WIDTH)} ${at(baseY - ux * TIP_HALF_WIDTH)}z`,
    labelX: label.x,
    labelY: label.y,
    labelled: Math.hypot(endX - startX, endY - startY) >= MIN_LABELLED_LENGTH
      && ![...boxes.values()].some(box => boxesOverlap(box, label)),
  }
}

/** A point on the line; `stop` runs from 0 to 1. */
export function studioOntologyRoutePoint({ curve }: StudioOntologyRoute, stop: number): { x: number; y: number } {
  const [startX, startY, controlX, controlY, endX, endY] = curve
  const rest = 1 - stop
  return {
    x: rest * rest * startX + 2 * rest * stop * controlX + stop * stop * endX,
    y: rest * rest * startY + 2 * rest * stop * controlY + stop * stop * endY,
  }
}

function routeLines(lines: StudioOntologyGraphLine[], boxes: Map<string, StudioOntologyBox>): StudioOntologyRoute[] {
  const parallels = new Map<string, number>()
  return lines.flatMap(line => {
    const from = boxes.get(line.source)
    const to = boxes.get(line.target)
    if (!from || !to) return []
    const pair = `${line.source}|${line.target}`
    const nth = parallels.get(pair) ?? 0
    parallels.set(pair, nth + 1)
    return [routeLine(line, from, to, LINE_BEND * (1 + nth * 1.5), boxes)]
  })
}

/** After boxes were dragged, only the lines joined to them are routed again; the rest stay as they are. */
export function rerouteStudioOntologyLines(
  routes: StudioOntologyRoute[], boxes: Map<string, StudioOntologyBox>, moved: ReadonlyMap<string, unknown>,
): StudioOntologyRoute[] {
  return routes.map(route => {
    const { line, bend } = route
    const from = boxes.get(line.source)
    const to = boxes.get(line.target)
    return from && to && (moved.has(line.source) || moved.has(line.target)) ? routeLine(line, from, to, bend, boxes) : route
  })
}

export function layoutStudioOntologyGraph(
  content: StudioOntologyGraphContent, sizeOf: (id: string) => StudioOntologyBoxSize, plan: StudioOntologyRingPlan,
): StudioOntologyGraphLayout {
  const nodes = content.items.map((item): StudioOntologyRingNode => {
    const atCenter = item.depth === 0
    return { id: item.id, depth: item.depth, angle: 0, x: 0, y: 0, ...sizeOf(item.id), ...(atCenter && { fx: 0, fy: 0 }) }
  })
  const pairs = new Set(content.lines.flatMap(line => [`${line.source}|${line.target}`, `${line.target}|${line.source}`]))
  const rings = placeRings(nodes, (a, b) => pairs.has(`${a}|${b}`), plan)
  const boxes = new Map(nodes.map(node => [
    node.id, { x: Math.round(node.x), y: Math.round(node.y), width: node.width, height: node.height },
  ]))
  return { boxes, rings, routes: routeLines(content.lines, boxes) }
}
