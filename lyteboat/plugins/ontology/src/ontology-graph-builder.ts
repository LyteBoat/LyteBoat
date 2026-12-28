/**
 * Builds the ontology graph from the registry and the code graph: an asset
 * becomes a node, a declaration becomes edges, and test coverage is read off
 * the code graph.
 * @module @lyteboat/ontology/ontology-graph-builder
 */

import { isAbsolute, relative, sep } from 'node:path'
import type { JsonValue } from '@lyteboat/contracts'
import type { OntologyDomainData, OntologyEdgeKind, OntologyGraphEdgeData, OntologyGraphNodeData } from '@lyteboat/contracts/ontology'
import { findTsCodeCoveringTests } from './code-graph/index.ts'
import type { TsCodeGraph, TsCodeNode } from './code-graph/index.ts'
import { ONTOLOGY_OBJECT_FINDER_NAME } from './ontology-declarations.ts'
import type { OntologyObjectTypeDeclaration } from './ontology-declarations.ts'
import { mergeOntologyEntryInputs } from './ontology-entry-inputs.ts'
import { bindOntologyFacts } from './ontology-fact-binding.ts'
import type { OntologyFactSource, OntologyFactSourceKind } from './ontology-fact-binding.ts'
import { describeOntologyFields } from './ontology-field-details.ts'
import { ONTOLOGY_NODE_KIND_LINK, ONTOLOGY_NODE_KIND_TEST, OntologyGraph } from './ontology-graph.ts'
import type { OntologyAsset, OntologyRegistry } from './ontology-registry.ts'

const ONTOLOGY_TESTED_ASSET_KINDS: readonly string[] = ['rule', 'calculation', 'action']
const ONTOLOGY_TEST_COVERAGE_DEPTH = 3
const READ_FACT_KINDS: readonly OntologyFactSourceKind[] = ['subject', 'link', 'calculation', 'business_dictionary']

/** What a graph is built from. */
interface OntologyGraphBuildInput {
  registry: OntologyRegistry
  codeGraph: TsCodeGraph
  /** The ontology root; a node's file path is relative to it. */
  root: string
  versionId: string
  domains: readonly OntologyDomainData[]
  /** Module name to the module's file, relative to the root: where an asset the code graph lacks is reported. */
  moduleFiles: ReadonlyMap<string, string>
}

type NodeDetail = Record<string, JsonValue>

/**
 * An asset's node id on the code graph: the module name, then the name the module exports it under.
 * @param asset - a registered asset.
 * @returns the code node id.
 */
function ontologyCodeNodeId(asset: OntologyAsset): string {
  return `${asset.module}.${asset.name}`
}

/** Only the marks that hold are written: an unmarked node has no extra key. */
function withMarks(detail: NodeDetail, marks: Readonly<Record<string, boolean>>): NodeDetail {
  return { ...detail, ...Object.fromEntries(Object.entries(marks).filter(([, marked]) => marked).map(([name]) => [name, true])) }
}

function relativePath(filePath: string, root: string): string {
  const relativeToRoot = relative(root, filePath)
  return (relativeToRoot.startsWith('..') || isAbsolute(relativeToRoot) ? filePath : relativeToRoot).split(sep).join('/')
}

function factNames(sources: readonly OntologyFactSource[]): JsonValue {
  return sources.map(source => ({ name: source.name, kind: source.kind, ref_id: source.refId }))
}

/** A business dictionary value as the graph stores it: a JSON value as it is, anything else as its text. */
function storedValue(value: unknown): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return value.map(storedValue)
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, storedValue(item)]))
  }
  return String(value)
}

/** One build: collects nodes and edges. */
class OntologyGraphBuild {
  readonly nodes = new Map<string, OntologyGraphNodeData>()
  readonly edges: OntologyGraphEdgeData[] = []
  private readonly assetCodeNodeIds = new Set<string>()

  constructor(private readonly input: OntologyGraphBuildInput) {}

  addAsset(asset: OntologyAsset): void {
    const { registry, codeGraph } = this.input
    const node = this.assetNode(asset, codeGraph.node(ontologyCodeNodeId(asset)))
    this.nodes.set(node.nodeId, node)
    if (node.codeNodeId !== '') this.assetCodeNodeIds.add(node.codeNodeId)
    const declaration = asset.declaration
    switch (declaration.kind) {
      case 'object':
        this.addLinks(asset, declaration, node)
        break
      case 'rule':
      case 'calculation':
      case 'action': {
        this.addEdgeToDeclared(node, 'applies_to', declaration.on)
        for (const requiredRule of declaration.requires) this.addEdgeToDeclared(node, 'requires', requiredRule)
        const sources = bindOntologyFacts(registry, asset)
        this.addFactEdges(node, sources)
        this.addReferenceEdges(asset, node, sources)
        break
      }
      case 'provider':
        this.addEdgeToDeclared(node, 'serves', declaration.serves)
        break
      case 'gateway':
      case 'business_dictionary':
        break
    }
  }

  addCoveringTests(asset: OntologyAsset): void {
    const node = this.nodes.get(asset.assetId)
    if (node === undefined || !ONTOLOGY_TESTED_ASSET_KINDS.includes(asset.kind) || node.codeNodeId === '') return
    for (const test of findTsCodeCoveringTests(this.input.codeGraph, node.codeNodeId, ONTOLOGY_TEST_COVERAGE_DEPTH)) {
      if (!this.reachesWithoutOtherAssets(test.nodeId, node.codeNodeId)) continue
      if (!this.nodes.has(test.nodeId)) this.nodes.set(test.nodeId, this.testNode(test, asset.domain))
      this.edges.push({ sourceId: test.nodeId, targetId: node.nodeId, kind: 'covers', provenance: 'scanned', line: test.startLine })
    }
  }

  /**
   * A test covers an asset only when it reaches it without passing another
   * asset: an action that lists a rule in `requires` references the rule on
   * the code graph, and a test that only touches the action is no test of
   * that rule.
   */
  private reachesWithoutOtherAssets(testId: string, targetCodeNodeId: string): boolean {
    const seen = new Set([testId])
    let frontier = [testId]
    for (let depth = 0; depth < ONTOLOGY_TEST_COVERAGE_DEPTH; depth += 1) {
      const reached: string[] = []
      for (const current of frontier) {
        for (const edge of this.input.codeGraph.outgoingEdges(current)) {
          if (edge.kind === 'contains' || seen.has(edge.targetId)) continue
          seen.add(edge.targetId)
          const owner = this.owningAssetCodeNodeId(edge.targetId)
          if (owner === targetCodeNodeId) return true
          if (owner === undefined) reached.push(edge.targetId)
        }
      }
      frontier = reached
    }
    return false
  }

  private owningAssetCodeNodeId(codeNodeId: string): string | undefined {
    for (let current = codeNodeId; current !== ''; current = current.slice(0, Math.max(current.lastIndexOf('.'), 0))) {
      if (this.assetCodeNodeIds.has(current)) return current
    }
    return undefined
  }

  private addLinks(owner: OntologyAsset, declaration: OntologyObjectTypeDeclaration, ownerNode: OntologyGraphNodeData): void {
    for (const [linkName, link] of Object.entries(declaration.links)) {
      const target = this.input.registry.linkTarget(owner, linkName)
      const line = ownerNode.startLine
      const linkNode: OntologyGraphNodeData = {
        nodeId: `${owner.assetId}.${linkName}`,
        kind: ONTOLOGY_NODE_KIND_LINK,
        domain: owner.domain,
        name: linkName,
        label: '',
        aliases: [],
        description: '',
        // A link is a property of the object's declaration; it has no symbol of its own on the code graph.
        codeNodeId: '',
        codeKind: '',
        filePath: ownerNode.filePath,
        startLine: line,
        endLine: line,
        detail: withMarks({ many: link.many, target: target?.assetId ?? '' }, { internal: this.isInternal(owner) || this.isInternal(target) }),
      }
      this.nodes.set(linkNode.nodeId, linkNode)
      this.addEdge(ownerNode, linkNode.nodeId, 'has_link', line)
      if (target !== undefined) this.addEdge(linkNode, target.assetId, 'links_to', line)
    }
  }

  private addFactEdges(node: OntologyGraphNodeData, sources: readonly OntologyFactSource[]): void {
    for (const source of sources) {
      if (READ_FACT_KINDS.includes(source.kind)) this.addEdge(node, source.refId, 'reads', node.startLine)
      else if (source.kind === 'gateway' && source.refId !== '') this.addEdge(node, source.refId, 'submits_to', node.startLine)
    }
  }

  /** An object type an input refers to by id is also read by the entry; one that already has a read edge gets no second. */
  private addReferenceEdges(asset: OntologyAsset, node: OntologyGraphNodeData, sources: readonly OntologyFactSource[]): void {
    const readIds = new Set(sources.filter(source => READ_FACT_KINDS.includes(source.kind)).map(source => source.refId))
    for (const reference of mergeOntologyEntryInputs(this.input.registry, asset).references.values()) {
      const objectTypeId = reference.objectType.assetId
      if (readIds.has(objectTypeId)) continue
      readIds.add(objectTypeId)
      this.addEdge(node, objectTypeId, 'reads', node.startLine)
    }
  }

  private addEdgeToDeclared(node: OntologyGraphNodeData, kind: OntologyEdgeKind, declared: object): void {
    const target = this.input.registry.assetOf(declared)
    if (target !== undefined) this.addEdge(node, target.assetId, kind, node.startLine)
  }

  private addEdge(source: OntologyGraphNodeData, targetId: string, kind: OntologyEdgeKind, line: number): void {
    this.edges.push({ sourceId: source.nodeId, targetId, kind, provenance: 'declared', line })
  }

  private assetDetail(asset: OntologyAsset): NodeDetail {
    const { registry } = this.input
    const declaration = asset.declaration
    switch (declaration.kind) {
      case 'business_dictionary':
        return withMarks(
          { value: storedValue(declaration.entry.value), unit: declaration.entry.unit, bounds: declaration.entry.bounds === undefined ? null : [...declaration.entry.bounds] },
          { internal: this.isInternal(asset) },
        )
      case 'object':
        return withMarks(
          { fields: describeOntologyFields(declaration.fields, undefined, registry), id_label: declaration.idLabel },
          { internal: this.isInternal(asset), findable: this.isFindable(asset) },
        )
      case 'rule':
      case 'calculation': {
        const inputs = mergeOntologyEntryInputs(registry, asset)
        return withMarks(
          { facts: factNames(bindOntologyFacts(registry, asset)), ...inputs.fields.length > 0 ? { inputs: [...inputs.fields] } : {} },
          { guard: declaration.guard, internal: this.isInternal(asset) },
        )
      }
      case 'action':
        return withMarks(
          { fields: describeOntologyFields(declaration.fields, undefined, registry), confirm: declaration.confirm, facts: factNames(bindOntologyFacts(registry, asset)) },
          { internal: this.isInternal(asset) },
        )
      case 'provider':
      case 'gateway':
        return {}
    }
  }

  /**
   * Whether the model sees an asset through the tools; decided here only, and
   * written as the node's internal mark. An asset marked internal counts; a
   * rule, a calculation, or an action on an internal object counts with it,
   * or the model could read and execute the object through them with an id.
   */
  private isInternal(asset: OntologyAsset | undefined): boolean {
    if (asset === undefined) return false
    const declaration = asset.declaration
    switch (declaration.kind) {
      case 'business_dictionary':
        return declaration.entry.internal
      case 'object':
        return declaration.internal
      case 'rule':
      case 'calculation':
        return declaration.internal || this.isInternal(this.input.registry.assetOf(declaration.on))
      case 'action':
        return this.isInternal(this.input.registry.assetOf(declaration.on))
      case 'provider':
      case 'gateway':
        return false
    }
  }

  /** Whether the object's provider has `find`: only then is it found by name. */
  private isFindable(objectType: OntologyAsset): boolean {
    return this.input.registry.assets('provider').some(provider => provider.declaration.kind === 'provider'
      && provider.declaration.serves === objectType.declared
      && provider.declaration.fetcherNames.has(ONTOLOGY_OBJECT_FINDER_NAME))
  }

  private assetNode(asset: OntologyAsset, codeNode: TsCodeNode | undefined): OntologyGraphNodeData {
    // An asset the code graph lacks is still a node, placed at its module's file, so a check can report it.
    const filePath = codeNode === undefined ? this.input.moduleFiles.get(asset.module) ?? '' : relativePath(codeNode.filePath, this.input.root)
    const startLine = codeNode?.startLine ?? 0
    return {
      nodeId: asset.assetId,
      kind: asset.kind,
      domain: asset.domain,
      name: asset.name,
      label: asset.label,
      aliases: asset.aliases,
      description: asset.description,
      codeNodeId: codeNode?.nodeId ?? '',
      codeKind: codeNode?.kind ?? '',
      filePath,
      startLine,
      endLine: codeNode?.endLine ?? startLine,
      detail: this.assetDetail(asset),
    }
  }

  private testNode(test: TsCodeNode, domain: string): OntologyGraphNodeData {
    return {
      nodeId: test.nodeId,
      kind: ONTOLOGY_NODE_KIND_TEST,
      domain,
      name: test.name,
      label: '',
      aliases: [],
      description: test.docstring.trim().split('\n')[0] ?? '',
      codeNodeId: test.nodeId,
      codeKind: test.kind,
      filePath: relativePath(test.filePath, this.input.root),
      startLine: test.startLine,
      endLine: test.endLine,
      detail: {},
    }
  }
}

/**
 * Build the ontology graph. An asset the code graph does not have is still a
 * node, with an empty `codeNodeId`, and the checks report it.
 * @param input - the registry, the code graph, the root, the version, and the domains.
 * @returns the graph.
 */
export function buildOntologyGraph(input: OntologyGraphBuildInput): OntologyGraph {
  const build = new OntologyGraphBuild(input)
  for (const asset of input.registry.assets()) build.addAsset(asset)
  for (const asset of input.registry.assets()) build.addCoveringTests(asset)
  return new OntologyGraph({ versionId: input.versionId, root: input.root, domains: input.domains, nodes: [...build.nodes.values()], edges: build.edges, codeGraph: input.codeGraph })
}
