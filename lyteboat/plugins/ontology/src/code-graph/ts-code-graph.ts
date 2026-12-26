/**
 * The in-memory code graph of TypeScript sources: nodes, edges, references
 * that were not resolved, and build diagnostics.
 * @module @lyteboat/ontology/code-graph/ts-code-graph
 */

/** The kinds of a code node. */
export type TsCodeNodeKind = 'module' | 'class' | 'function' | 'method' | 'variable' | 'import'

/** The kinds of a code edge. `declares`: a declaring call (`ontologyRule({…})`) and the variable it is assigned to. */
export type TsCodeEdgeKind = 'contains' | 'calls' | 'instantiates' | 'imports' | 'extends' | 'references' | 'declares'

/** The edge kinds that count as "this node uses that one". */
export const TS_CODE_CALL_EDGE_KINDS: readonly TsCodeEdgeKind[] = ['calls', 'references', 'imports', 'instantiates']

/**
 * A symbol of the code. A module's, class's, function's, method's, and
 * variable's id is its qualified name: the module name (the file's path
 * relative to its root, without extension, `/` as `.`), then the symbol's
 * path, as `order.rules.order.no_parcel_shipped`. An import's id is
 * `scope#import:name`, so it never collides with a submodule of that name.
 */
export interface TsCodeNode {
  nodeId: string
  kind: TsCodeNodeKind
  name: string
  qualifiedName: string
  filePath: string
  startLine: number
  endLine: number
  /** The leading JSDoc's first line. */
  docstring: string
  signature: string
  isAsync: boolean
  /** A `test(...)` or `it(...)` call's callback: `name` is the title, behind the enclosing `describe` titles joined with ` > `. */
  isTest: boolean
  /** For a variable assigned a call's result (`export const x = ontologyRule({…})`): the callee as written. */
  assignedCallName: string
  /** For an import: the module specifier and the imported name, as `specifier#name`. */
  importTarget: string
}

/** A directed edge between two nodes. */
export interface TsCodeEdge {
  sourceId: string
  targetId: string
  kind: TsCodeEdgeKind
  line: number
}

/**
 * A reference that resolved to no node. `isExternal`: the name reaches,
 * through an import, outside the scanned roots, and `importTarget` is that
 * module specifier and name.
 */
export interface TsCodeUnresolvedReference {
  sourceId: string
  name: string
  kind: TsCodeEdgeKind
  line: number
  isExternal: boolean
  importTarget: string
}

/** A file the build left out, and why. */
export interface TsCodeDiagnostic {
  filePath: string
  line: number
  message: string
}

/** What a code graph is built from. */
export interface TsCodeGraphContent {
  nodes: readonly TsCodeNode[]
  edges: readonly TsCodeEdge[]
  unresolvedReferences?: readonly TsCodeUnresolvedReference[]
  diagnostics?: readonly TsCodeDiagnostic[]
}

function edgesOfKinds(edges: readonly TsCodeEdge[], kinds: readonly TsCodeEdgeKind[] | undefined): TsCodeEdge[] {
  return kinds === undefined ? [...edges] : edges.filter(edge => kinds.includes(edge.kind))
}

/** The read-only code graph: a node by id, edges by their start or end and kind. Order is the build's. */
export class TsCodeGraph {
  readonly edges: readonly TsCodeEdge[]
  readonly unresolvedReferences: readonly TsCodeUnresolvedReference[]
  readonly diagnostics: readonly TsCodeDiagnostic[]
  private readonly nodesById = new Map<string, TsCodeNode>()
  private readonly outgoing = new Map<string, TsCodeEdge[]>()
  private readonly incoming = new Map<string, TsCodeEdge[]>()

  constructor(content: TsCodeGraphContent) {
    for (const node of content.nodes) this.nodesById.set(node.nodeId, node)
    const edgesByKey = new Map<string, TsCodeEdge>()
    for (const edge of content.edges) {
      const edgeKey = JSON.stringify([edge.sourceId, edge.targetId, edge.kind, edge.line])
      if (!edgesByKey.has(edgeKey)) edgesByKey.set(edgeKey, edge)
    }
    this.edges = [...edgesByKey.values()]
    this.unresolvedReferences = [...(content.unresolvedReferences ?? [])]
    this.diagnostics = [...(content.diagnostics ?? [])]
    for (const edge of this.edges) {
      this.outgoing.set(edge.sourceId, [...(this.outgoing.get(edge.sourceId) ?? []), edge])
      this.incoming.set(edge.targetId, [...(this.incoming.get(edge.targetId) ?? []), edge])
    }
  }

  /** Every node, in the order of the build. */
  get nodes(): readonly TsCodeNode[] {
    return [...this.nodesById.values()]
  }

  /** @returns the node of an id, or `undefined`. */
  node(nodeId: string): TsCodeNode | undefined {
    return this.nodesById.get(nodeId)
  }

  /** @returns the edges leaving a node, of the given kinds when given. */
  outgoingEdges(nodeId: string, kinds?: readonly TsCodeEdgeKind[]): TsCodeEdge[] {
    return edgesOfKinds(this.outgoing.get(nodeId) ?? [], kinds)
  }

  /** @returns the edges arriving at a node, of the given kinds when given. */
  incomingEdges(nodeId: string, kinds?: readonly TsCodeEdgeKind[]): TsCodeEdge[] {
    return edgesOfKinds(this.incoming.get(nodeId) ?? [], kinds)
  }
}
