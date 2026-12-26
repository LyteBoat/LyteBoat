/**
 * Which nodes the graph draws and on which ring: a domain's whole graph, or
 * one definition with the levels above and below it.
 * @module @lyteboat/studio-web/client/studio-ontology-graph-scope
 */

import type { StudioOntologyPageEdge, StudioOntologyPageNode, StudioOntologyPageAnswer } from '@lyteboat/contracts/studio'
import { compareStudioOntologyKinds } from './studio-ontology-vocabulary.ts'

export interface StudioOntologyIndex {
  nodes: Map<string, StudioOntologyPageNode>
  /** The edges leaving a definition: what it uses. */
  outgoing: Map<string, StudioOntologyPageEdge[]>
  /** The edges arriving at a definition: what uses it. */
  incoming: Map<string, StudioOntologyPageEdge[]>
}

export function buildStudioOntologyIndex(view: StudioOntologyPageAnswer): StudioOntologyIndex {
  const nodes = new Map(view.nodes.map(node => [node.id, node]))
  const outgoing = new Map<string, StudioOntologyPageEdge[]>(view.nodes.map(node => [node.id, []]))
  const incoming = new Map<string, StudioOntologyPageEdge[]>(view.nodes.map(node => [node.id, []]))
  for (const edge of view.edges) {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) continue
    outgoing.get(edge.source)?.push(edge)
    incoming.get(edge.target)?.push(edge)
  }
  return { nodes, outgoing, incoming }
}

export interface StudioOntologyScope {
  center: string | null
  /** The ring of each node; the center is 0. */
  depths: Map<string, number>
}

const EGO_DEPTH = 2
/** A domain's whole graph has three rings; anything further sits on the outermost, or the graph would keep growing outward. */
const DOMAIN_RINGS = 3

type Neighbours = (id: string) => string[]

function walk(start: string, neighbours: Neighbours, limit: number): Map<string, number> {
  const depths = new Map([[start, 0]])
  let frontier = [start]
  for (let depth = 1; frontier.length > 0 && depth <= limit; depth += 1) {
    const next: string[] = []
    for (const id of frontier) {
      for (const other of neighbours(id)) {
        if (depths.has(other)) continue
        depths.set(other, depth)
        next.push(other)
      }
    }
    frontier = next
  }
  return depths
}

const usedBy = (index: StudioOntologyIndex): Neighbours => id => (index.incoming.get(id) ?? []).map(edge => edge.source)
const uses = (index: StudioOntologyIndex): Neighbours => id => (index.outgoing.get(id) ?? []).map(edge => edge.target)

/** Walks along the edges for what the center uses and against them for what uses it, never turning on the way. `expanded` walks to the end. */
export function studioOntologyEgoScope(index: StudioOntologyIndex, center: string, expanded: boolean): StudioOntologyScope {
  const limit = expanded ? Infinity : EGO_DEPTH
  const depths = walk(center, usedBy(index), limit)
  for (const [id, depth] of walk(center, uses(index), limit)) {
    depths.set(id, Math.min(depth, depths.get(id) ?? Infinity))
  }
  return { center, depths }
}

/** Every definition of a domain, with the definitions of other domains joined to them directly. The object with the most lines is the center. */
export function studioOntologyDomainScope(index: StudioOntologyIndex, domain: string): StudioOntologyScope {
  const members = [...index.nodes.values()].filter(node => node.domain === domain)
  const included = new Set(members.map(node => node.id))
  const neighbours: Neighbours = id => [...usedBy(index)(id), ...uses(index)(id)]
  for (const node of members) for (const other of neighbours(node.id)) included.add(other)

  const degree = (node: StudioOntologyPageNode) => neighbours(node.id).length
  const hub = [...members].sort((a, b) =>
    Number(b.kind === 'object') - Number(a.kind === 'object') || degree(b) - degree(a) || a.id.localeCompare(b.id))[0]
  if (!hub) return { center: null, depths: new Map() }

  const reached = walk(hub.id, id => neighbours(id).filter(other => included.has(other)), Infinity)
  const furthest = Math.min(DOMAIN_RINGS, Math.max(1, ...reached.values()))
  const depths = new Map([...included].map(id => [id, Math.min(reached.get(id) ?? furthest, furthest)]))
  return { center: hub.id, depths }
}

/** One box of the graph: a definition, or the definitions of one kind on one ring gathered into a pile. */
export type StudioOntologyGraphItem =
  | { type: 'definition'; id: string; depth: number; node: StudioOntologyPageNode }
  | { type: 'pile'; id: string; depth: number; kind: string; count: number; open: boolean }

export interface StudioOntologyGraphLine {
  id: string
  source: string
  target: string
  kind: string
  /** The edges between definitions this line stands for; more than one when an end is a pile. */
  edgeIds: string[]
}

export function studioOntologyLineId({ source, kind, target }: { source: string; kind: string; target: string }): string {
  return `${source}|${kind}|${target}`
}

export interface StudioOntologyGraphContent {
  center: string | null
  items: StudioOntologyGraphItem[]
  lines: StudioOntologyGraphLine[]
}

const PILE_THRESHOLD = 6

/** More than 6 of one kind on a ring become a pile, and an edge to any of them goes to the pile. */
export function studioOntologyGraphContent(
  index: StudioOntologyIndex, scope: StudioOntologyScope, openPiles: ReadonlySet<string>,
): StudioOntologyGraphContent {
  const batches = new Map<string, { depth: number; kind: string; nodes: StudioOntologyPageNode[] }>()
  for (const [id, depth] of scope.depths) {
    const node = index.nodes.get(id)
    if (!node) continue
    const key = id === scope.center ? 'center' : `pile:${scope.center}:${depth}:${node.kind}`
    const batch = batches.get(key)
    if (batch) batch.nodes.push(node)
    else batches.set(key, { depth, kind: node.kind, nodes: [node] })
  }

  const items: StudioOntologyGraphItem[] = []
  const itemOf = new Map<string, string>()
  const ordered = [...batches].sort(([, a], [, b]) => a.depth - b.depth || compareStudioOntologyKinds(a.kind, b.kind))
  for (const [key, { depth, kind, nodes }] of ordered) {
    const piled = nodes.length > PILE_THRESHOLD
    const open = openPiles.has(key)
    if (piled) items.push({ type: 'pile', id: key, depth, kind, count: nodes.length, open })
    for (const node of nodes) {
      itemOf.set(node.id, piled && !open ? key : node.id)
      if (!piled || open) items.push({ type: 'definition', id: node.id, depth, node })
    }
  }

  const lines = new Map<string, StudioOntologyGraphLine>()
  for (const id of scope.depths.keys()) {
    for (const edge of index.outgoing.get(id) ?? []) {
      const source = itemOf.get(edge.source)
      const target = itemOf.get(edge.target)
      // A link to itself is listed in the detail panel only; the graph has no useful line to draw for it.
      if (!source || !target || source === target) continue
      const lineId = studioOntologyLineId({ source, kind: edge.kind, target })
      const line = lines.get(lineId) ?? { id: lineId, source, target, kind: edge.kind, edgeIds: [] }
      const edgeId = studioOntologyLineId(edge)
      if (!line.edgeIds.includes(edgeId)) line.edgeIds.push(edgeId)
      lines.set(lineId, line)
    }
  }
  return { center: scope.center, items, lines: [...lines.values()] }
}
