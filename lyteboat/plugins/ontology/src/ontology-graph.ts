/**
 * The ontology graph: business nodes and the edges between them, over the
 * code graph of the same source.
 * @module @lyteboat/ontology/ontology-graph
 */

import type { JsonValue } from '@lyteboat/contracts'
import type { OntologyDomainData, OntologyGraphEdgeData, OntologyGraphNodeData } from '@lyteboat/contracts/ontology'
import type { TsCodeGraph } from './code-graph/ts-code-graph.ts'

export const ONTOLOGY_NODE_KIND_LINK = 'link'
export const ONTOLOGY_NODE_KIND_TEST = 'test'

/**
 * Whether the model cannot see a node through the tools: one declared
 * `internal`, an entry on an internal object, or a link with an internal end.
 * The catalog, the search, the query, the execution, and the name replacement
 * in results ask this one mark, decided when the graph is built.
 * @param node - a graph node.
 * @returns true for an internal node.
 */
export function isOntologyNodeInternal(node: OntologyGraphNodeData): boolean {
  return node.detail['internal'] === true
}

/**
 * The inputs a caller gives an entry: an action's fields, or a rule's or a calculation's merged input table.
 * @param node - a graph node.
 * @returns the field details, empty when the node takes none.
 */
export function ontologyNodeInputs(node: OntologyGraphNodeData): readonly JsonValue[] {
  const inputs = node.detail[node.kind === 'action' ? 'fields' : 'inputs']
  return Array.isArray(inputs) ? inputs : []
}

/** What a graph is built from. */
export interface OntologyGraphContent {
  /** The hash of the source it was compiled from. */
  versionId: string
  /** The ontology root; a node's `filePath` is relative to it. */
  root: string
  domains: readonly OntologyDomainData[]
  nodes: readonly OntologyGraphNodeData[]
  edges: readonly OntologyGraphEdgeData[]
  codeGraph: TsCodeGraph
}

function edgesOfKinds(edges: readonly OntologyGraphEdgeData[], kinds: readonly string[] | undefined): OntologyGraphEdgeData[] {
  return kinds === undefined ? [...edges] : edges.filter(edge => kinds.includes(edge.kind))
}

/** The read-only ontology graph. Nodes and edges keep the order of the compilation. */
export class OntologyGraph {
  readonly versionId: string
  readonly root: string
  readonly domains: readonly OntologyDomainData[]
  readonly codeGraph: TsCodeGraph
  readonly edges: readonly OntologyGraphEdgeData[]
  private readonly nodesById = new Map<string, OntologyGraphNodeData>()
  private readonly outgoing = new Map<string, OntologyGraphEdgeData[]>()
  private readonly incoming = new Map<string, OntologyGraphEdgeData[]>()
  private readonly nodeIdsByCodeNode = new Map<string, string>()

  constructor(content: OntologyGraphContent) {
    this.versionId = content.versionId
    this.root = content.root
    this.domains = content.domains
    this.codeGraph = content.codeGraph
    for (const node of content.nodes) {
      this.nodesById.set(node.nodeId, node)
      if (node.codeNodeId !== '') this.nodeIdsByCodeNode.set(node.codeNodeId, node.nodeId)
    }
    const edgesByKey = new Map<string, OntologyGraphEdgeData>()
    for (const edge of content.edges) {
      const edgeKey = JSON.stringify([edge.sourceId, edge.targetId, edge.kind, edge.provenance, edge.line])
      if (!edgesByKey.has(edgeKey)) edgesByKey.set(edgeKey, edge)
    }
    this.edges = [...edgesByKey.values()]
    for (const edge of this.edges) {
      this.outgoing.set(edge.sourceId, [...(this.outgoing.get(edge.sourceId) ?? []), edge])
      this.incoming.set(edge.targetId, [...(this.incoming.get(edge.targetId) ?? []), edge])
    }
  }

  /** Every node, in the order of the compilation. */
  get nodes(): readonly OntologyGraphNodeData[] {
    return [...this.nodesById.values()]
  }

  /** @returns the node of an id, or `undefined`. */
  node(nodeId: string): OntologyGraphNodeData | undefined {
    return this.nodesById.get(nodeId)
  }

  /** @returns the business node a code graph node stands for, or `undefined` when it is none. */
  nodeOfCode(codeNodeId: string): OntologyGraphNodeData | undefined {
    const nodeId = this.nodeIdsByCodeNode.get(codeNodeId)
    return nodeId === undefined ? undefined : this.nodesById.get(nodeId)
  }

  /** @returns the nodes of the given kinds and domain; either may be left out. */
  nodesOf(kinds?: readonly string[], domain?: string): OntologyGraphNodeData[] {
    return [...this.nodesById.values()].filter(node => (kinds === undefined || kinds.includes(node.kind)) && (domain === undefined || node.domain === domain))
  }

  /** @returns the edges leaving a node, of the given kinds when given. */
  outgoingEdges(nodeId: string, kinds?: readonly string[]): OntologyGraphEdgeData[] {
    return edgesOfKinds(this.outgoing.get(nodeId) ?? [], kinds)
  }

  /** @returns the edges arriving at a node, of the given kinds when given. */
  incomingEdges(nodeId: string, kinds?: readonly string[]): OntologyGraphEdgeData[] {
    return edgesOfKinds(this.incoming.get(nodeId) ?? [], kinds)
  }
}
