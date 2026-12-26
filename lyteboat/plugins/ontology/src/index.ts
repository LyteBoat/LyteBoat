/**
 * @lyteboat/ontology — the ontology engine behind the `ontology` service. A
 * domain declares its business in code with this package's declaring
 * functions: object types and their links, rules, calculations, actions, data
 * providers, gateways, and business dictionary entries. The service compiles
 * the domains under its root into one in-memory graph when it starts and
 * refuses to start when a check finds an error. An agent that names domains
 * gets three fixed tools (`ontology_discover`, `ontology_query`,
 * `ontology_execute`) and the domains' catalog in its system prompt; fetching
 * facts, judging rules, waiting for the user's confirmation, submitting, and
 * keeping the receipt are the engine's, and none of it calls a model.
 * @module @lyteboat/ontology
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'
import z from '@deepseek-ai/schemastery'
import { LYTEBOAT_ONTOLOGY_SECTION_ORDER } from '@lyteboat/contracts/ontology'
import type { OntologyExecutionResult, OntologyIssue } from '@lyteboat/contracts/ontology'
import { renderOntologyAgentGuide } from './ontology-agent-guide.ts'
import { compileOntology, OntologyLoadRefused } from './ontology-compiler.ts'
import type { OntologyCompilation } from './ontology-compiler.ts'
import type { OntologyGraph } from './ontology-graph.ts'
import { DEFAULT_ONTOLOGY_IMPACT_DEPTH, DEFAULT_ONTOLOGY_SEARCH_LIMIT, ontologyImpact, searchOntologyNodes } from './ontology-graph-search.ts'
import type { OntologyImpact, OntologySearchHit, OntologySearchOptions } from './ontology-graph-search.ts'

export { ontologyActorOf } from './ontology-actor.ts'
export type { OntologyActor } from './ontology-actor.ts'
export { accept, isOntologyDecision, OntologySubmitRefused, reject, unknown } from './ontology-decision.ts'
export type { OntologyDecision, OntologyDecisionOutcome, OntologyReceipt } from './ontology-decision.ts'
export {
  ONTOLOGY_LINK_FETCHER_PREFIX,
  ONTOLOGY_OBJECT_FETCHER_NAME,
  ONTOLOGY_OBJECT_FINDER_NAME,
  ontologyAction,
  ontologyActor,
  ontologyBusinessDictionary,
  ontologyCalculation,
  ontologyDeclarationOf,
  ontologyDomain,
  ontologyGateway,
  ontologyIdempotencyKey,
  ontologyLink,
  ontologyObject,
  ontologyOptional,
  ontologyParams,
  ontologyProvider,
  ontologyRef,
  ontologyReferencedObjectType,
  ontologyRule,
} from './ontology-declarations.ts'
export type {
  OntologyAction,
  OntologyActionDeclaration,
  OntologyActorFact,
  OntologyBusinessDictionary,
  OntologyBusinessDictionaryDeclaration,
  OntologyCalculation,
  OntologyCalculationHandle,
  OntologyDataProvider,
  OntologyDeclaration,
  OntologyDomainDeclaration,
  OntologyFact,
  OntologyFacts,
  OntologyFactValue,
  OntologyFactValues,
  OntologyFunctionDeclaration,
  OntologyGatewayClass,
  OntologyGatewayDeclaration,
  OntologyIdempotencyKeyFact,
  OntologyLink,
  OntologyLinks,
  OntologyObjectFields,
  OntologyObjectType,
  OntologyObjectTypeDeclaration,
  OntologyOptionalFact,
  OntologyParamsFact,
  OntologyProviderClass,
  OntologyProviderDeclaration,
  OntologyRule,
  OntologyRuleHandle,
} from './ontology-declarations.ts'
export { bindOntologyFacts, ONTOLOGY_ACTOR_NAME, ONTOLOGY_CALLER_PARAMS_NAME, ONTOLOGY_IDEMPOTENCY_KEY_NAME, ontologyFactNameOfObjectType } from './ontology-fact-binding.ts'
export type { OntologyFactSource, OntologyFactSourceKind } from './ontology-fact-binding.ts'
export { isOntologyNodeInternal, ONTOLOGY_NODE_KIND_LINK, ONTOLOGY_NODE_KIND_TEST, OntologyGraph, ontologyNodeInputs } from './ontology-graph.ts'
export type { OntologyGraphContent } from './ontology-graph.ts'
export { ONTOLOGY_SEARCH_MATCH } from './ontology-graph-search.ts'
export type { OntologyImpact, OntologyImpactRoute, OntologySearchHit, OntologySearchMatch, OntologySearchOptions } from './ontology-graph-search.ts'
export { OntologyRegistry } from './ontology-registry.ts'
export type { OntologyAsset, OntologyDuplicateAsset } from './ontology-registry.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    ontology: OntologyService
  }
}

export interface Config {
  /** The ontology root: each subdirectory with a `src/index.ts` is one domain. Absent: no ontology is loaded, and an agent that names a domain fails to mount. */
  root?: string
  /** `refuse` (default): an error of the checks stops the start. `report`: the errors are kept for `issues()`, as a command that prints them needs, and no agent can declare domains. */
  onError?: 'refuse' | 'report'
  /** How many candidates a search by name returns at most; default 10. */
  findLimit?: number
  /** How many entries a search lists at most; default 10. */
  searchLimit?: number
  /** How many days a run stays in the run log; default 90. */
  runRetentionDays?: number
}

const DEFAULT_FIND_LIMIT = 10
const DEFAULT_RUN_RETENTION_DAYS = 90

const Config: z<Config> = z.object({
  root: z.string(),
  onError: z.union(['refuse', 'report'] as const).default('refuse'),
  findLimit: z.natural().default(DEFAULT_FIND_LIMIT),
  searchLimit: z.natural().default(DEFAULT_ONTOLOGY_SEARCH_LIMIT),
  runRetentionDays: z.natural().default(DEFAULT_RUN_RETENTION_DAYS),
})

/** What an agent declares: the domains it works on. Its tools see these domains only. */
export interface OntologyAgentDeclaration {
  agentId: string
  domains: readonly string[]
}

/** One agent's executions, as the confirm, cancel, and status routes reach them. */
export interface OntologyAgentExecutions {
  /**
   * Confirm an execution that waits for its user: check everything again and submit.
   * @returns the result after the submit. `needs_confirmation` true: a fact was not fetched and the execution still waits. An execution that is not waiting is returned as it stands and is not submitted again.
   */
  confirm(executionId: string, userId: string): Promise<OntologyExecutionResult>
  /** Cancel an execution that waits for its user. @returns the execution as it stands now. */
  cancel(executionId: string, userId: string): Promise<OntologyExecutionResult>
  /** @returns the execution as it stands now; `invalid` when there is none or it is another user's. */
  status(executionId: string, userId: string): Promise<OntologyExecutionResult>
}

/** Host service: the compiled ontology and what runs on it. */
export default class OntologyService extends Service {
  static inject = ['systemPrompt']
  // The loader applies a class plugin's static Config, not the module's.
  static Config = Config

  private compilation: OntologyCompilation | undefined
  private readonly declarations = new Map<string, OntologyAgentDeclaration>()

  constructor(ctx: Context, private readonly ontologyConfig: Config = {}) {
    super(ctx, 'ontology')
  }

  async [Service.init](): Promise<void> {
    const { root, onError } = this.ontologyConfig
    if (root === undefined) return
    const compilation = await compileOntology(root)
    if (onError !== 'report') compilation.requireLoadable()
    this.compilation = compilation
    const { graph } = compilation
    this.ctx.logger.info(`lyteboat ontology: loaded version=${graph.versionId} domains=${graph.domains.map(domain => domain.name).join(',')} nodes=${graph.nodes.length} warnings=${compilation.warnings.length}`)
  }

  /** Whether an ontology root is configured and compiled. */
  get isLoaded(): boolean {
    return this.compilation !== undefined
  }

  /** @returns the compiled graph. @throws when no ontology is loaded. */
  graph(): OntologyGraph {
    return this.loaded().graph
  }

  /** @returns every finding of the checks on the loaded ontology, errors and warnings; empty when none is loaded. */
  issues(): readonly OntologyIssue[] {
    return this.compilation?.issues ?? []
  }

  /**
   * Find nodes by what a user says.
   * @param query - a label, an alias, an id, or business words.
   * @param options - what narrows the search; `limit` defaults to the configured `searchLimit`.
   * @returns the hits, best first.
   */
  search(query: string, options: OntologySearchOptions = {}): OntologySearchHit[] {
    return searchOntologyNodes(this.graph(), query, { limit: this.ontologyConfig.searchLimit ?? DEFAULT_ONTOLOGY_SEARCH_LIMIT, ...options })
  }

  /**
   * What a change to one node touches.
   * @param nodeId - the node that changes.
   * @param maxDepth - how many layers the code graph's part follows.
   * @returns the impact, empty when the node does not exist.
   */
  impact(nodeId: string, maxDepth = DEFAULT_ONTOLOGY_IMPACT_DEPTH): OntologyImpact {
    return ontologyImpact(this.graph(), nodeId, maxDepth)
  }

  /** @returns what each mounted agent declared, by agent id. */
  agents(): readonly OntologyAgentDeclaration[] {
    return [...this.declarations.values()]
  }

  /**
   * Give an agent its domains, in the calling scope: the domains' catalog
   * and the tools' usage in the system prompt, and the three ontology tools.
   * @param declaration - the agent and its domains.
   * @returns the exact disposer that withdraws both.
   * @throws when no ontology is loaded, the ontology has errors, or a domain is not one of its domains.
   */
  declare(declaration: OntologyAgentDeclaration): () => void {
    const compilation = this.compilation
    if (compilation === undefined) throw new Error(`agent ${declaration.agentId} declares ontology domains (${declaration.domains.join(', ')}) but no ontology is loaded: give the host an ontology root (--ontology <dir>)`)
    if (compilation.errors.length > 0) throw new OntologyLoadRefused(compilation.errors)
    if (declaration.domains.length === 0) throw new Error(`agent ${declaration.agentId} declares an empty list of ontology domains: name at least one, or leave the field out`)
    const guide = renderOntologyAgentGuide(compilation.graph, declaration.domains)
    const disposeSection = this.ctx.systemPrompt.section({ name: 'lyteboat:ontology', order: LYTEBOAT_ONTOLOGY_SECTION_ORDER, text: guide })
    this.declarations.set(declaration.agentId, declaration)
    return () => {
      this.declarations.delete(declaration.agentId)
      disposeSection()
    }
  }

  /**
   * One agent's executions.
   * @param agentId - the agent.
   * @returns its executions, or `undefined` when the agent names no domain.
   */
  executionsOf(agentId: string): OntologyAgentExecutions | undefined {
    if (!this.declarations.has(agentId)) return undefined
    throw new Error(`@lyteboat/ontology: executionsOf is not implemented (${agentId})`)
  }

  private loaded(): OntologyCompilation {
    if (this.compilation === undefined) throw new Error('@lyteboat/ontology: no ontology is loaded: give the host an ontology root (--ontology <dir>)')
    return this.compilation
  }
}
