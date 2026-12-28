/**
 * The names of internal nodes: the results the model reads do not carry them,
 * while the agent's own code sees them as before.
 * @module @lyteboat/ontology/ontology-internal-names
 */

import type { JsonValue } from '@lyteboat/contracts'
import type { OntologyGraphNodeData } from '@lyteboat/contracts/ontology'
import { ontologyFactNameOfObjectType } from './ontology-fact-binding.ts'
import { isOntologyNodeInternal, ONTOLOGY_NODE_KIND_LINK } from './ontology-graph.ts'
import type { OntologyGraph } from './ontology-graph.ts'
import type { OntologyPlainObject } from './ontology-query-results.ts'

// The reference implementation's words (`ontology_internal_names.py`), which the model reads in a reason.
const INTERNAL_FACT_WORDS = '内部数据'

/** How a node is written as a fact name; empty for a node that is never a fact. */
function factNameOf(node: OntologyGraphNodeData): string {
  if (node.kind === 'calculation' || node.kind === ONTOLOGY_NODE_KIND_LINK) return node.name
  if (node.kind === 'business_dictionary') return node.name.toLowerCase()
  return node.kind === 'object' ? ontologyFactNameOfObjectType(node.name) : ''
}

function isPlainObject(plain: JsonValue | undefined): plain is OntologyPlainObject {
  return typeof plain === 'object' && plain !== null && !Array.isArray(plain)
}

/**
 * The ids of the internal nodes of some domains and their names as facts, to
 * take out of a result the model reads. An internal node whose fact name a
 * visible node shares keeps its name: taken out, the model could not see what
 * the visible one is missing.
 */
export class OntologyInternalNames {
  private readonly nodeIds: ReadonlySet<string>
  private readonly factNames: ReadonlySet<string>
  private readonly nameInText: RegExp | undefined

  /**
   * @param graph - the compiled graph.
   * @param domains - the domains whose nodes count.
   */
  constructor(graph: OntologyGraph, domains: Iterable<string>) {
    const nodes = [...domains].flatMap(domain => graph.nodesOf(undefined, domain))
    this.nodeIds = new Set(nodes.filter(isOntologyNodeInternal).map(node => node.nodeId))
    const visibleNames = new Set(nodes.filter(node => !isOntologyNodeInternal(node)).map(factNameOf))
    const names = new Set(nodes.filter(isOntologyNodeInternal).map(factNameOf).filter(name => name !== '' && !visibleNames.has(name)))
    this.factNames = names
    const alternatives = [...names].sort((left, right) => right.length - left.length).map(name => name.replace(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`))
    // A fact name is an identifier: it is a whole name only when no letter, digit, or underscore touches it.
    this.nameInText = alternatives.length > 0 ? new RegExp(`(?<![A-Za-z0-9_])(?:${alternatives.join('|')})(?![A-Za-z0-9_])`, 'gu') : undefined
  }

  /** @returns whether the id is an internal node's. */
  isInternal(nodeId: string): boolean {
    return this.nodeIds.has(nodeId)
  }

  /**
   * Take the names of internal nodes out of a query's or an execution's result.
   * @param result - the result as the model would read it.
   * @returns a copy: the entries of `missing` and `evidence` that point at an internal node removed, an internal rule's entry of `rules` removed, and an internal fact name in `reason` replaced by "内部数据".
   */
  withoutInternalNames(result: OntologyPlainObject): OntologyPlainObject {
    const cleaned: OntologyPlainObject = { ...result }
    const { missing, evidence, rules, reason } = result
    if (Array.isArray(missing)) cleaned['missing'] = missing.filter(name => typeof name !== 'string' || !this.factNames.has(name))
    if (Array.isArray(evidence)) cleaned['evidence'] = evidence.filter(item => !this.pointsAtInternalNode(item))
    if (Array.isArray(rules)) {
      cleaned['rules'] = rules
        .filter(rule => !isPlainObject(rule) || typeof rule['rule_id'] !== 'string' || !this.isInternal(rule['rule_id']))
        .map(rule => (isPlainObject(rule) ? this.withoutInternalNames(rule) : rule))
    }
    if (typeof reason === 'string' && this.nameInText !== undefined) cleaned['reason'] = reason.replace(this.nameInText, INTERNAL_FACT_WORDS)
    return cleaned
  }

  private pointsAtInternalNode(evidence: JsonValue): boolean {
    if (!isPlainObject(evidence)) return false
    const { fact, source } = evidence
    return (typeof fact === 'string' && this.factNames.has(fact)) || (typeof source === 'string' && this.nodeIds.has(source))
  }
}
