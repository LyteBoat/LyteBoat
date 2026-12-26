/**
 * The discover runner: finds entries on the ontology graph by what a user
 * says, without a model call. The Chinese text is the model-facing wording of
 * the engine this is ported from (`ontology_discover_runner.py`), kept as is.
 * @module @lyteboat/ontology/ontology-discover-runner
 */

import type { OntologyGraphNodeData } from '@lyteboat/contracts/ontology'
import { ONTOLOGY_NODE_KIND_TEST } from './ontology-graph.ts'
import type { OntologyGraph } from './ontology-graph.ts'
import { DEFAULT_ONTOLOGY_SEARCH_LIMIT, ONTOLOGY_SEARCH_MATCH, searchOntologyNodes } from './ontology-graph-search.ts'
import type { OntologySearchMatch } from './ontology-graph-search.ts'

/** Providers, gateways, links, and tests are not what a user speaks of; they are not searched by default. */
const ONTOLOGY_DISCOVERABLE_KINDS: readonly string[] = ['action', 'calculation', 'rule', 'object', 'business_dictionary']
const SEARCH_NEXT_WITHOUT_HITS = '没有原样命中。从系统提示词的目录里按意思挑。'

const SEARCH_MATCH_NAMES: Readonly<Record<OntologySearchMatch, string>> = {
  [ONTOLOGY_SEARCH_MATCH.exactName]: 'exact_name',
  [ONTOLOGY_SEARCH_MATCH.nameInQuery]: 'name_in_query',
  [ONTOLOGY_SEARCH_MATCH.queryInName]: 'query_in_name',
  [ONTOLOGY_SEARCH_MATCH.allWordsInText]: 'all_words_in_text',
  [ONTOLOGY_SEARCH_MATCH.someWordsInText]: 'some_words_in_text',
}

/** A node in short. `label` is the business name; a link has none and shows its name in the code. */
type OntologyDiscoverNodeSummary = {
  node_id: string
  kind: string
  label: string
  description: string
}

/** A node that matched: `match` is how, `matched_text` is which text. */
type OntologyDiscoverSearchHit = {
  node: OntologyDiscoverNodeSummary
  aliases: string[]
  match: string
  matched_text: string
}

/**
 * One search, as the model reads it; the hits are ordered as the graph search
 * orders them. With a bad argument (an unknown kind, a `limit` under 1)
 * nothing is searched and `reason` says what is wrong. A search without a hit
 * says in `next` how to go on. `knowledge_sources` is always empty. A type,
 * so it is JSON and a tool returns it as it is.
 */
type OntologyDiscoverSearchResult = {
  query: string
  hits: OntologyDiscoverSearchHit[]
  knowledge_sources: string[]
  reason: string
  next: string
}

/** What narrows one search. Without `kinds`, actions, calculations, rules, objects, and business dictionary entries are searched. */
interface OntologyDiscoverSearchOptions {
  kinds?: readonly string[]
  limit?: number
}

/** Names the values that cannot be used and the ones that can; empty when all can. */
function unusableValuesReason(what: string, given: readonly string[], usable: readonly string[]): string {
  const unusable = given.filter(value => !usable.includes(value))
  return unusable.length === 0 ? '' : `不认识的${what}：${unusable.join('、')}。可以用的${what}：${usable.join('、')}`
}

function nodeSummary(node: OntologyGraphNodeData): OntologyDiscoverNodeSummary {
  return { node_id: node.nodeId, kind: node.kind, label: node.label !== '' ? node.label : node.name, description: node.description }
}

/** Searches one graph by what a user says; it only reads the graph. */
export class OntologyDiscoverRunner {
  private readonly searchableKinds: readonly string[]

  /**
   * @param graph - the compiled graph.
   * @param domains - given: only these domains' nodes are found.
   * @param hideInternal - true keeps internal nodes out, as the model's tool does.
   * @throws when `domains` names a domain the graph does not have.
   */
  constructor(private readonly graph: OntologyGraph, private readonly domains?: readonly string[], private readonly hideInternal = false) {
    const reason = unusableValuesReason('领域', domains ?? [], graph.domains.map(domain => domain.name))
    if (reason !== '') throw new Error(reason)
    this.searchableKinds = [...new Set(graph.nodes.map(node => node.kind))].filter(kind => kind !== ONTOLOGY_NODE_KIND_TEST).sort()
  }

  /**
   * Find entries by what a user says.
   * @param query - business words.
   * @param options - the kinds and the limit.
   * @returns the result; `hits` is empty when nothing matched or nothing was searched.
   */
  search(query: string, options: OntologyDiscoverSearchOptions = {}): OntologyDiscoverSearchResult {
    const limit = options.limit ?? DEFAULT_ONTOLOGY_SEARCH_LIMIT
    const reason = unusableValuesReason('种类', options.kinds ?? [], this.searchableKinds) || (limit >= 1 ? '' : `limit 至少是 1，给的是 ${limit}`)
    if (reason !== '') return { query, hits: [], knowledge_sources: [], reason, next: '' }
    const hits = searchOntologyNodes(this.graph, query, {
      kinds: options.kinds ?? ONTOLOGY_DISCOVERABLE_KINDS,
      ...this.domains === undefined ? {} : { domains: this.domains },
      limit,
      includeInternal: !this.hideInternal,
    })
    return {
      query,
      hits: hits.map(hit => ({ node: nodeSummary(hit.node), aliases: [...hit.node.aliases], match: SEARCH_MATCH_NAMES[hit.match], matched_text: hit.matchedText })),
      knowledge_sources: [],
      reason: '',
      next: hits.length > 0 ? '' : SEARCH_NEXT_WITHOUT_HITS,
    }
  }
}
