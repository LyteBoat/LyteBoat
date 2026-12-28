/**
 * Queries on a code graph: whom a node uses, what a change to a node touches,
 * and which tests cover it.
 * @module @lyteboat/ontology/code-graph/ts-code-graph-queries
 */

import { TS_CODE_CALL_EDGE_KINDS } from './ts-code-graph.ts'
import type { TsCodeEdge, TsCodeGraph, TsCodeNode, TsCodeNodeKind } from './ts-code-graph.ts'

export const DEFAULT_TS_CODE_IMPACT_DEPTH = 3
export const DEFAULT_TS_CODE_IMPACT_MAX_NODES = 10_000

/** The kinds that count with their members: a class, and a variable whose declaring call holds a class expression. */
const MEMBER_OWNER_KINDS: readonly TsCodeNodeKind[] = ['class', 'variable']

/** A neighbouring node and the edge that reaches it. */
export interface TsCodeNeighbor {
  node: TsCodeNode
  edge: TsCodeEdge
}

/** The subgraph a change to one node touches. `nodes[0]` is the start; `truncated`: the node limit was hit. */
export interface TsCodeImpact {
  nodes: readonly TsCodeNode[]
  edges: readonly TsCodeEdge[]
  truncated: boolean
}

/**
 * Whom a node calls, references, imports, or constructs. Each callee is reported once, with the first edge.
 * @param graph - the code graph.
 * @param nodeId - the start.
 * @param maxDepth - how many layers to follow; 1 by default.
 * @returns the callees.
 */
export function findTsCodeCallees(graph: TsCodeGraph, nodeId: string, maxDepth = 1): TsCodeNeighbor[] {
  const reportedIds = new Set([nodeId])
  const neighbors: TsCodeNeighbor[] = []
  let frontier = [nodeId]
  for (let depth = 0; depth < maxDepth; depth += 1) {
    const edges = frontier.flatMap(frontierId => graph.outgoingEdges(frontierId, TS_CODE_CALL_EDGE_KINDS))
    frontier = []
    for (const edge of edges) {
      const node = graph.node(edge.targetId)
      if (node === undefined || reportedIds.has(edge.targetId)) continue
      reportedIds.add(edge.targetId)
      neighbors.push({ node, edge })
      frontier.push(edge.targetId)
    }
  }
  return neighbors
}

/** One walk of an impact radius: the nodes and edges collected so far, under the node limit. */
class TsCodeImpactWalk {
  readonly nodes = new Map<string, TsCodeNode>()
  readonly edges: TsCodeEdge[] = []
  truncated = false

  constructor(private readonly graph: TsCodeGraph, private readonly maxNodes: number) {}

  /** @returns the nodes with the members of every class or declaring variable among them, at every depth. */
  withMembers(nodeIds: readonly string[]): string[] {
    const expanded = [...nodeIds]
    for (const nodeId of expanded) {
      const node = this.graph.node(nodeId)
      if (node === undefined || !MEMBER_OWNER_KINDS.includes(node.kind)) continue
      for (const edge of this.graph.outgoingEdges(nodeId, ['contains'])) {
        if (!this.collect(edge.targetId)) continue
        this.edges.push(edge)
        expanded.push(edge.targetId)
      }
    }
    return expanded
  }

  /** @returns the nodes that depend on the given ones and were not collected before. */
  dependentsOf(nodeIds: readonly string[]): string[] {
    const reached: string[] = []
    const dependencyEdges = nodeIds.flatMap(nodeId => this.graph.incomingEdges(nodeId)).filter(edge => edge.kind !== 'contains')
    for (const edge of dependencyEdges) {
      if (this.collect(edge.sourceId)) reached.push(edge.sourceId)
      if (this.nodes.has(edge.sourceId)) this.edges.push(edge)
    }
    return reached
  }

  private collect(nodeId: string): boolean {
    const node = this.graph.node(nodeId)
    if (node === undefined || this.nodes.has(nodeId)) return false
    if (this.nodes.size >= this.maxNodes) {
      this.truncated = true
      return false
    }
    this.nodes.set(nodeId, node)
    return true
  }
}

/**
 * Walk the dependency edges backwards from a node and collect what a change
 * to it touches. A class counts with its members, and so does a variable
 * whose declaring call holds a class expression; a module is not expanded
 * into its members, because importing a node does not make every function of
 * the module use it; `contains` edges are not followed upwards.
 * @param graph - the code graph.
 * @param nodeId - the start.
 * @param maxDepth - how many layers to follow.
 * @param maxNodes - the node limit.
 * @returns the touched subgraph, empty when the start is not in the graph.
 */
export function tsCodeImpactRadius(graph: TsCodeGraph, nodeId: string, maxDepth = DEFAULT_TS_CODE_IMPACT_DEPTH, maxNodes = DEFAULT_TS_CODE_IMPACT_MAX_NODES): TsCodeImpact {
  const start = graph.node(nodeId)
  if (start === undefined) return { nodes: [], edges: [], truncated: false }
  const walk = new TsCodeImpactWalk(graph, Math.max(1, maxNodes))
  walk.nodes.set(nodeId, start)
  let frontier = [nodeId]
  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth += 1) frontier = walk.dependentsOf(walk.withMembers(frontier))
  return { nodes: [...walk.nodes.values()], edges: walk.edges, truncated: walk.truncated }
}

/**
 * The test functions in a node's impact radius: the ones that use it directly, and through a helper.
 * @param graph - the code graph.
 * @param nodeId - the start.
 * @param maxDepth - how many layers to follow.
 * @param maxNodes - the node limit.
 * @returns the tests.
 */
export function findTsCodeCoveringTests(graph: TsCodeGraph, nodeId: string, maxDepth = DEFAULT_TS_CODE_IMPACT_DEPTH, maxNodes = DEFAULT_TS_CODE_IMPACT_MAX_NODES): TsCodeNode[] {
  return tsCodeImpactRadius(graph, nodeId, maxDepth, maxNodes).nodes.filter(node => node.isTest)
}
