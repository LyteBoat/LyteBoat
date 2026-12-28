/**
 * The compiled ontology graph as the ontology page shows it. Link nodes and
 * test nodes are not on the page: a link becomes one edge between two
 * objects, a test is listed on the definition it covers. A rule with `guard`
 * stays a rule and carries the mark. A pure function of the graph and the
 * checks' findings.
 * @module @lyteboat/studio-api/studio-ontology-page
 */

import { basename } from 'node:path'
import type { JsonValue } from '@lyteboat/contracts'
import type { OntologyGraphNodeData, OntologyIssue } from '@lyteboat/contracts/ontology'
import type {
  StudioOntologyBusinessDictionaryValue,
  StudioOntologyPageAnswer,
  StudioOntologyPageEdge,
  StudioOntologyPageField,
  StudioOntologyPageNode,
} from '@lyteboat/contracts/studio'
import type { OntologyGraph } from '@lyteboat/ontology'

const LINK_KIND = 'link'
const TEST_KIND = 'test'
const OFF_PAGE_KINDS: readonly string[] = [LINK_KIND, TEST_KIND]
const OFF_PAGE_EDGE_KINDS: readonly string[] = ['has_link', 'covers']

/** The page of a Studio without an ontology. */
export const STUDIO_ONTOLOGY_PAGE_EMPTY: StudioOntologyPageAnswer = { version: '', domains: [], nodes: [], edges: [], issues: [] }

type JsonObject = { readonly [key: string]: JsonValue }

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textOf(value: JsonValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

function listOf(value: JsonValue | undefined): readonly JsonValue[] {
  return Array.isArray(value) ? value : []
}

function locationOf(graph: OntologyGraph, filePath: string, line: number): string {
  if (filePath === '') return ''
  const path = `${basename(graph.root)}/${filePath}`
  return line > 0 ? `${path}:${String(line)}` : path
}

/** An object's fields, or what a caller gives an action, a rule, or a calculation. */
function declaredFieldsOf(node: OntologyGraphNodeData): readonly JsonValue[] {
  return listOf(node.detail[node.kind === 'object' || node.kind === 'action' ? 'fields' : 'inputs'])
}

/** The field list; a field whose value is another model is followed by that model's fields, named `outer.inner`. */
function pageFieldsOf(fields: readonly JsonValue[], parent = ''): StudioOntologyPageField[] {
  return fields.filter(isJsonObject).flatMap((field) => {
    const name = `${parent}${textOf(field['name'])}`
    const reference = field['reference']
    return [
      {
        name,
        type: isJsonObject(reference) ? textOf(reference['id_label']) : textOf(field['type']),
        required: field['required'] === true,
        description: textOf(field['description']),
        choices: listOf(field['choices']).map(choice => String(choice)),
        many: field['many'] === true,
      },
      ...pageFieldsOf(listOf(field['fields']), `${name}.`),
    ]
  })
}

/**
 * Every node a change to `nodeId` reaches along the declared edges, walked
 * backwards until nothing new turns up; a data provider first reaches the
 * objects it serves. `has_link` is not walked backwards: changing a link does
 * not touch what reads only the object.
 */
function dependentsOf(graph: OntologyGraph, nodeId: string): OntologyGraphNodeData[] {
  const reached = new Map<string, OntologyGraphNodeData>()
  let frontier = [nodeId]
  while (frontier.length > 0) {
    const next: string[] = []
    for (const current of frontier) {
      const dependentIds = [
        ...current === nodeId ? graph.outgoingEdges(current, ['serves']).map(edge => edge.targetId) : [],
        ...graph.incomingEdges(current).filter(edge => edge.kind !== 'has_link').map(edge => edge.sourceId),
      ]
      for (const dependentId of dependentIds) {
        const dependent = graph.node(dependentId)
        if (dependent === undefined || dependentId === nodeId || reached.has(dependentId)) continue
        reached.set(dependentId, dependent)
        next.push(dependentId)
      }
    }
    frontier = next
  }
  return [...reached.values()]
}

/** The tests that cover a definition directly; a business dictionary entry has none of its own and takes those of the rules, calculations, and actions that read it. */
function coveringTestsOf(graph: OntologyGraph, node: OntologyGraphNodeData): OntologyGraphNodeData[] {
  if (node.kind === 'business_dictionary') return dependentsOf(graph, node.nodeId).filter(dependent => dependent.kind === TEST_KIND)
  return graph.incomingEdges(node.nodeId, ['covers']).flatMap((edge) => {
    const test = graph.node(edge.sourceId)
    return test === undefined ? [] : [test]
  })
}

function scalarText(value: JsonValue | undefined): string {
  if (typeof value === 'boolean') return value ? '是' : '否'
  return String(value ?? '')
}

function businessDictionaryValueOf(detail: OntologyGraphNodeData['detail']): StudioOntologyBusinessDictionaryValue {
  const value = detail['value']
  const bounds = listOf(detail['bounds'])
  const scalar = typeof value !== 'object' || value === null
  return {
    text: scalar ? scalarText(value) : JSON.stringify(value, null, 2),
    scalar,
    unit: textOf(detail['unit']),
    bounds: bounds.length === 2 ? [scalarText(bounds[0]), scalarText(bounds[1])] : null,
  }
}

function pageNodeOf(graph: OntologyGraph, node: OntologyGraphNodeData, domainLabel: string): StudioOntologyPageNode {
  const confirm = node.detail['confirm']
  return {
    id: node.nodeId,
    kind: node.kind,
    domain: node.domain,
    domainLabel,
    label: node.label === '' ? node.name : node.label,
    aliases: [...node.aliases],
    description: node.description,
    location: locationOf(graph, node.filePath, node.startLine),
    fields: pageFieldsOf(declaredFieldsOf(node)),
    businessDictionary: node.kind === 'business_dictionary' ? businessDictionaryValueOf(node.detail) : null,
    confirm: typeof confirm === 'boolean' ? confirm : null,
    guard: node.detail['guard'] === true,
    internal: node.detail['internal'] === true,
    tests: coveringTestsOf(graph, node).map(test => ({ name: test.name, description: test.description, location: locationOf(graph, test.filePath, test.startLine) })),
  }
}

/** The edges between definitions. The two edges through a link node join into one, which keeps the link's name. */
function pageEdgesOf(graph: OntologyGraph): StudioOntologyPageEdge[] {
  const edges = new Map<string, StudioOntologyPageEdge>()
  for (const edge of graph.edges) {
    if (OFF_PAGE_EDGE_KINDS.includes(edge.kind)) continue
    let source = graph.node(edge.sourceId)
    let target = graph.node(edge.targetId)
    if (source === undefined || target === undefined) continue
    let link: OntologyGraphNodeData | undefined
    if (source.kind === LINK_KIND) {
      link = source
      source = graph.node(link.nodeId.slice(0, Math.max(0, link.nodeId.lastIndexOf('.'))))
    } else if (target.kind === LINK_KIND) {
      link = target
      target = graph.node(textOf(link.detail['target']))
    }
    if (source === undefined || target === undefined) continue
    const { nodeId: sourceId } = source
    const { nodeId: targetId } = target
    // Reading the object a definition already applies to says nothing `applies_to` did not.
    if (link === undefined && edge.kind === 'reads' && graph.outgoingEdges(sourceId, ['applies_to']).some(applied => applied.targetId === targetId)) continue
    const pageEdge = { source: sourceId, target: targetId, kind: edge.kind, link: link?.name ?? '', many: link?.detail['many'] === true }
    edges.set(JSON.stringify(pageEdge), pageEdge)
  }
  return [...edges.values()]
}

/**
 * Lay a loaded ontology out for the page.
 * @param graph - the compiled graph.
 * @param issues - the findings of the checks on it.
 * @returns the page's data: domains, definitions, edges, and findings.
 */
export function studioOntologyPageOf(graph: OntologyGraph, issues: readonly OntologyIssue[]): StudioOntologyPageAnswer {
  const domainLabels = new Map(graph.domains.map(domain => [domain.name, domain.label === '' ? domain.name : domain.label]))
  return {
    version: graph.versionId,
    domains: graph.domains.map(domain => ({ name: domain.name, label: domainLabels.get(domain.name) ?? domain.name, description: domain.description })),
    nodes: graph.nodes.filter(node => !OFF_PAGE_KINDS.includes(node.kind)).map(node => pageNodeOf(graph, node, domainLabels.get(node.domain) ?? node.domain)),
    edges: pageEdgesOf(graph),
    issues: issues.map(issue => ({ code: issue.code, message: issue.message, hint: issue.hint, nodeId: issue.nodeId, location: locationOf(graph, issue.filePath, issue.line) })),
  }
}
