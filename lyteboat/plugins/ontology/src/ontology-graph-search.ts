/**
 * Finding entries on the ontology graph and what a change touches. The search
 * compares text in memory; it uses no full-text index.
 * @module @lyteboat/ontology/ontology-graph-search
 */

import type { OntologyGraphNodeData } from '@lyteboat/contracts/ontology'
import { tsCodeImpactRadius } from './code-graph/index.ts'
import type { TsCodeNode, TsCodeNodeKind } from './code-graph/index.ts'
import { isOntologyNodeInternal, ONTOLOGY_NODE_KIND_TEST } from './ontology-graph.ts'
import type { OntologyGraph } from './ontology-graph.ts'

export const DEFAULT_ONTOLOGY_SEARCH_LIMIT = 10
/** Only the code graph's part of an impact goes by layers; business relations are walked to the end. */
export const DEFAULT_ONTOLOGY_IMPACT_DEPTH = 3
const MIN_MENTIONED_NAME_LENGTH = 2
/** A module importing a name does not put everything in the module at stake; the function that uses it appears by itself. */
const NOT_AFFECTED_CODE_KINDS: readonly TsCodeNodeKind[] = ['module', 'import']

/** How a node matched; a smaller number ranks first. */
export const ONTOLOGY_SEARCH_MATCH = {
  exactName: 0,
  nameInQuery: 1,
  queryInName: 2,
  allWordsInText: 3,
  someWordsInText: 4,
} as const

/** One of {@link ONTOLOGY_SEARCH_MATCH}'s ranks. */
export type OntologySearchMatch = typeof ONTOLOGY_SEARCH_MATCH[keyof typeof ONTOLOGY_SEARCH_MATCH]

/** A node that matched: how, and which text. */
export interface OntologySearchHit {
  node: OntologyGraphNodeData
  match: OntologySearchMatch
  matchedText: string
}

/** What narrows a search. */
export interface OntologySearchOptions {
  kinds?: readonly string[]
  /** Given: only these domains are searched. */
  domains?: readonly string[]
  limit?: number
  /** False keeps internal nodes out, as a search for the model does. Default true. */
  includeInternal?: boolean
}

/**
 * How a business node is touched. Along business relations `depth` counts
 * from 1 and `viaId` is the node of the layer before (the start, at layer 1).
 * A node touched only on the code graph has depth 0 and an empty `viaId`.
 */
export interface OntologyImpactRoute {
  nodeId: string
  depth: number
  viaId: string
}

/**
 * What a change to one node touches. `nodes` are the business nodes, tests
 * included; `routes` pairs with it in the same order; `codeNodes` are the
 * functions and classes of the code graph that are no business node;
 * `truncated`: the code graph's side hit its node limit.
 */
export interface OntologyImpact {
  nodes: readonly OntologyGraphNodeData[]
  codeNodes: readonly TsCodeNode[]
  truncated: boolean
  routes: readonly OntologyImpactRoute[]
}

function isAscii(text: string): boolean {
  // eslint-disable-next-line no-control-regex -- the ASCII range starts at NUL
  return /^[\x00-\x7f]*$/u.test(text)
}

function isMentioned(name: string, text: string): boolean {
  const lowered = name.toLowerCase()
  if (lowered.length < MIN_MENTIONED_NAME_LENGTH) return false
  if (!isAscii(lowered)) return text.includes(lowered)
  // An English alias matches as a whole word, so `lend` does not hit `calendar`.
  const escaped = lowered.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return new RegExp(`(?<![a-z0-9_])${escaped}(?![a-z0-9_])`, 'u').test(text)
}

function matchNode(node: OntologyGraphNodeData, text: string): OntologySearchHit | undefined {
  const businessNames = [node.label, ...node.aliases].filter(name => name !== '')
  for (const name of [...businessNames, node.name, node.nodeId]) {
    if (name.toLowerCase() === text) return { node, match: ONTOLOGY_SEARCH_MATCH.exactName, matchedText: name }
  }
  const mentioned = businessNames.filter(name => isMentioned(name, text))
  if (mentioned.length > 0) {
    // The longest mentioned name; the first of equals, as the names are listed.
    const longest = mentioned.reduce((best, name) => (name.length > best.length ? name : best))
    return { node, match: ONTOLOGY_SEARCH_MATCH.nameInQuery, matchedText: longest }
  }
  for (const name of [...businessNames, node.name]) {
    if (name.toLowerCase().includes(text)) return { node, match: ONTOLOGY_SEARCH_MATCH.queryInName, matchedText: name }
  }
  const searchable = [...businessNames, node.name, node.description].join(' ').toLowerCase()
  const words = text.split(/\s+/u).filter(word => word.length >= MIN_MENTIONED_NAME_LENGTH)
  const found = words.filter(word => searchable.includes(word))
  if (found.length === 0) return undefined
  return { node, match: found.length === words.length ? ONTOLOGY_SEARCH_MATCH.allWordsInText : ONTOLOGY_SEARCH_MATCH.someWordsInText, matchedText: found.join(' ') }
}

function compareHits(left: OntologySearchHit, right: OntologySearchHit): number {
  // When the query is part of a name, the shorter name is closer to it; in the other ranks a longer match is more credible.
  const closeness = (hit: OntologySearchHit): number => (hit.match === ONTOLOGY_SEARCH_MATCH.queryInName ? hit.matchedText.length : -hit.matchedText.length)
  if (left.match !== right.match) return left.match - right.match
  if (closeness(left) !== closeness(right)) return closeness(left) - closeness(right)
  return left.node.nodeId < right.node.nodeId ? -1 : left.node.nodeId > right.node.nodeId ? 1 : 0
}

/**
 * Find nodes by what a user says, ignoring case. Test nodes take no part.
 * In order: the query is the label, an alias, the name, or the id; the query
 * mentions a label or an alias (longer mention first); the query is part of a
 * name (shorter name first); every word of the query, split at spaces, is in
 * the names and the description; some of the words are. Every rank asks for
 * the text as written: a few shared characters are no match.
 * @param graph - the compiled graph.
 * @param query - what the user says.
 * @param options - what narrows the search.
 * @returns the hits, best first, at most `limit`.
 */
export function searchOntologyNodes(graph: OntologyGraph, query: string, options: OntologySearchOptions = {}): OntologySearchHit[] {
  const text = query.trim().toLowerCase()
  if (text === '') return []
  const { kinds, domains, limit = DEFAULT_ONTOLOGY_SEARCH_LIMIT, includeInternal = true } = options
  return graph.nodesOf(kinds)
    .filter(node => node.kind !== ONTOLOGY_NODE_KIND_TEST && (domains === undefined || domains.includes(node.domain)) && (includeInternal || !isOntologyNodeInternal(node)))
    .flatMap((node) => {
      const hit = matchNode(node, text)
      return hit === undefined ? [] : [hit]
    })
    .sort(compareHits)
    .slice(0, limit)
}

/** The nodes a change to `nodeId` touches directly: for a provider at the start, first the objects it serves; then the nodes that point at it. */
function dependentIds(graph: OntologyGraph, nodeId: string, isStart: boolean): string[] {
  const served = isStart ? graph.outgoingEdges(nodeId, ['serves']).map(edge => edge.targetId) : []
  // "The object has this link" is not walked backwards: changing a link leaves a rule that reads only the object alone.
  return [...served, ...graph.incomingEdges(nodeId).filter(edge => edge.kind !== 'has_link').map(edge => edge.sourceId)]
}

/** The business node of a code node, or of the class or variable it is declared in. */
function owningNode(graph: OntologyGraph, codeNode: TsCodeNode): OntologyGraphNodeData | undefined {
  let codeNodeId = codeNode.nodeId
  while (codeNodeId !== '') {
    const owner = graph.nodeOfCode(codeNodeId)
    if (owner !== undefined) return owner
    codeNodeId = codeNodeId.slice(0, Math.max(codeNodeId.lastIndexOf('.'), 0))
  }
  return undefined
}

/**
 * What a change to one node touches: the declared edges walked backwards,
 * joined with the impact radius on the code graph. Business relations are
 * walked until no new node appears; walking a few layers would miss nodes
 * without the caller seeing it. `maxDepth` bounds only the code graph's part,
 * where functions call one another. A provider is first walked forwards to
 * the objects it serves: change the fetching and every rule that reads the
 * object sees other data. The start is not in the result.
 * @param graph - the compiled graph.
 * @param nodeId - the node that changes.
 * @param maxDepth - how many layers the code graph's part follows.
 * @returns the impact, empty when the node does not exist.
 */
export function ontologyImpact(graph: OntologyGraph, nodeId: string, maxDepth = DEFAULT_ONTOLOGY_IMPACT_DEPTH): OntologyImpact {
  const start = graph.node(nodeId)
  if (start === undefined) return { nodes: [], codeNodes: [], truncated: false, routes: [] }
  const affected = new Map<string, OntologyGraphNodeData>()
  const routes = new Map<string, OntologyImpactRoute>()
  let frontier = [nodeId]
  for (let depth = 1; frontier.length > 0; depth += 1) {
    const reached: string[] = []
    for (const current of frontier) {
      for (const dependentId of dependentIds(graph, current, current === nodeId)) {
        const dependent = graph.node(dependentId)
        if (dependent === undefined || dependentId === nodeId || affected.has(dependentId)) continue
        affected.set(dependentId, dependent)
        routes.set(dependentId, { nodeId: dependentId, depth, viaId: current })
        reached.push(dependentId)
      }
    }
    frontier = reached
  }
  const codeNodes: TsCodeNode[] = []
  let truncated = false
  if (start.codeNodeId !== '') {
    const codeImpact = tsCodeImpactRadius(graph.codeGraph, start.codeNodeId, maxDepth)
    truncated = codeImpact.truncated
    for (const codeNode of codeImpact.nodes.slice(1)) {
      if (NOT_AFFECTED_CODE_KINDS.includes(codeNode.kind)) continue
      const owner = owningNode(graph, codeNode)
      if (owner === undefined) {
        codeNodes.push(codeNode)
      } else if (owner.nodeId !== nodeId && !affected.has(owner.nodeId)) {
        affected.set(owner.nodeId, owner)
        routes.set(owner.nodeId, { nodeId: owner.nodeId, depth: 0, viaId: '' })
      }
    }
  }
  return { nodes: [...affected.values()], codeNodes, truncated, routes: [...routes.values()] }
}
