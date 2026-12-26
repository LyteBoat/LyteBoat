/**
 * The code graph of a domain's TypeScript sources: symbols extracted with the
 * TypeScript compiler's parser, and imports, calls, references, and
 * inheritance resolved among them. The compiler builds one per compilation;
 * the checks walk it to tell what a rule's code reaches, and the impact query
 * walks it backwards.
 * @module @lyteboat/ontology/code-graph
 */

import { relative, sep } from 'node:path'
import { TsCodeGraph } from './ts-code-graph.ts'
import type { TsCodeEdge, TsCodeNode } from './ts-code-graph.ts'

export { TS_CODE_CALL_EDGE_KINDS, TsCodeGraph } from './ts-code-graph.ts'
export type { TsCodeDiagnostic, TsCodeEdge, TsCodeEdgeKind, TsCodeGraphContent, TsCodeNode, TsCodeNodeKind, TsCodeUnresolvedReference } from './ts-code-graph.ts'

export const DEFAULT_TS_CODE_IMPACT_DEPTH = 3
export const DEFAULT_TS_CODE_IMPACT_MAX_NODES = 10_000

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
 * Scan the TypeScript and JavaScript files under the roots. Files are
 * processed in path order, so one input gives one graph. A file that cannot
 * be read becomes a diagnostic and stays out; the others are processed.
 * @param roots - absolute directories; a module's name is its path relative to its root.
 * @returns the graph.
 */
export function buildTsCodeGraph(roots: readonly string[]): TsCodeGraph {
  throw new Error(`@lyteboat/ontology: buildTsCodeGraph is not implemented (${roots.length} roots)`)
}

/**
 * The module name of a file: its path relative to its root, without extension, `/` as `.`.
 * @param filePath - an absolute file path.
 * @param root - the root the file is under.
 * @returns the module name.
 */
export function tsModuleNameOf(filePath: string, root: string): string {
  return relative(root, filePath).split(sep).join('/').replace(/\.(?:m?ts|m?js)$/u, '').split('/').join('.')
}

/**
 * Whom a node calls, references, imports, or constructs. Each callee is reported once, with the first edge.
 * @param graph - the code graph.
 * @param nodeId - the start.
 * @param maxDepth - how many layers to follow; 1 by default.
 * @returns the callees.
 */
export function findTsCodeCallees(graph: TsCodeGraph, nodeId: string, maxDepth = 1): TsCodeNeighbor[] {
  throw new Error(`@lyteboat/ontology: findTsCodeCallees is not implemented (${nodeId}, depth ${maxDepth}, ${graph.edges.length} edges)`)
}

/**
 * Walk the dependency edges backwards from a node and collect what a change
 * to it touches. A class counts with its members; a module is not expanded
 * into its members; `contains` edges are not followed upwards.
 * @param graph - the code graph.
 * @param nodeId - the start.
 * @param maxDepth - how many layers to follow.
 * @param maxNodes - the node limit.
 * @returns the touched subgraph, empty when the start is not in the graph.
 */
export function tsCodeImpactRadius(graph: TsCodeGraph, nodeId: string, maxDepth = DEFAULT_TS_CODE_IMPACT_DEPTH, maxNodes = DEFAULT_TS_CODE_IMPACT_MAX_NODES): TsCodeImpact {
  throw new Error(`@lyteboat/ontology: tsCodeImpactRadius is not implemented (${nodeId}, depth ${maxDepth}, at most ${maxNodes} of ${graph.edges.length})`)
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
