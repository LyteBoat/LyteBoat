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
import type { OntologyExecutionResult, OntologyIssue, OntologyRunStore } from '@lyteboat/contracts/ontology'
import type {} from '@lyteboat/ontology-store'
import type {} from '@lyteboat/ontology-store/runs'
import type {} from '@lyteboat/request-context'
import type {} from '@lyteboat/tool-policy'
import { assembleOntologyAgent, loadOntologyEngine } from './ontology-agent-assembly.ts'
import type { OntologyAgentAssembly, OntologyEngine } from './ontology-agent-assembly.ts'
import { renderOntologyAgentGuide } from './ontology-agent-guide.ts'
import type { OntologyAgentQuery } from './ontology-agent-query.ts'
import { compileOntology, OntologyLoadRefused } from './ontology-compiler.ts'
import type { OntologyCompilation } from './ontology-compiler.ts'
import type { OntologyGraph } from './ontology-graph.ts'
import type { OntologyResultPresenter } from './ontology-result-presenter.ts'
import { DEFAULT_ONTOLOGY_IMPACT_DEPTH, DEFAULT_ONTOLOGY_SEARCH_LIMIT, ontologyImpact, searchOntologyNodes } from './ontology-graph-search.ts'
import type { OntologyImpact, OntologySearchHit, OntologySearchOptions } from './ontology-graph-search.ts'

export { ontologyActorOf } from './ontology-actor.ts'
export type { OntologyActor } from './ontology-actor.ts'
export type { OntologyAgentQuery } from './ontology-agent-query.ts'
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
export type { OntologyResultPresentation, OntologyResultPresenter, OntologyToolOutcome } from './ontology-result-presenter.ts'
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

/** What an agent declares: the domains it works on, and its presenter if it has one. Its tools see these domains only. */
export interface OntologyAgentDeclaration {
  agentId: string
  domains: readonly string[]
  /** Adds cards, the model's digest, and session state on top of a tool's result; the facts it cannot change. */
  presenter?: OntologyResultPresenter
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

const DAY_MS = 24 * 60 * 60 * 1000
/** How many expired runs one delete takes, so a long-unattended log is cleaned without one long write. */
const RUN_CLEANUP_BATCH_ROWS = 500

/** Host service: the compiled ontology and what runs on it. */
export default class OntologyService extends Service {
  static inject = ['systemPrompt', 'toolPolicy', 'requestContext']
  // The loader applies a class plugin's static Config, not the module's.
  static Config = Config

  private compilation: OntologyCompilation | undefined
  private engine: OntologyEngine | undefined
  private readonly assemblies = new Map<string, { declaration: OntologyAgentDeclaration; assembly: OntologyAgentAssembly }>()

  constructor(ctx: Context, private readonly ontologyConfig: Config = {}) {
    super(ctx, 'ontology')
  }

  async [Service.init](): Promise<void> {
    const { root, onError, findLimit } = this.ontologyConfig
    if (root === undefined) return
    const compilation = await compileOntology(root)
    if (onError !== 'report') compilation.requireLoadable()
    this.compilation = compilation
    if (compilation.errors.length === 0) this.engine = loadOntologyEngine(compilation, { ...findLimit === undefined ? {} : { findLimit }, logger: this.ctx.logger })
    const { graph } = compilation
    this.ctx.logger.info(`lyteboat ontology: loaded version=${graph.versionId} domains=${graph.domains.map(domain => domain.name).join(',')} nodes=${graph.nodes.length} errors=${compilation.errors.length} warnings=${compilation.warnings.length}`)
    this.ctx.inject(['ontologyStoreRuns'], (runsCtx) => {
      const runStore = runsCtx.ontologyStoreRuns.runs()
      const clean = (): void => { void this.deleteExpiredRuns(runStore) }
      runsCtx.effect(() => {
        clean()
        const timer = setInterval(clean, DAY_MS)
        // The cleanup must not keep a command that has finished from exiting.
        timer.unref()
        return () => { clearInterval(timer) }
      }, 'ontology: run log cleanup')
    })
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
    return [...this.assemblies.values()].map(mounted => mounted.declaration)
  }

  /**
   * Give an agent its domains, in the calling scope: the domains' catalog
   * and the tools' usage in the system prompt, and the three ontology tools.
   * The execution ledger and the run log are the `ontologyStore` and
   * `ontologyStoreRuns` services when the composition has them; without the
   * ledger the agent can validate and a submit answers `disabled`.
   * @param declaration - the agent, its domains, and its presenter.
   * @returns the exact disposer that withdraws all of it.
   * @throws when no ontology is loaded, the ontology has errors, or a domain is not one of its domains.
   */
  declare(declaration: OntologyAgentDeclaration): () => void {
    const compilation = this.compilation
    if (compilation === undefined) throw new Error(`agent ${declaration.agentId} declares ontology domains (${declaration.domains.join(', ')}) but no ontology is loaded: give the host an ontology root (--ontology <dir>)`)
    if (this.engine === undefined) throw new OntologyLoadRefused(compilation.errors)
    if (declaration.domains.length === 0) throw new Error(`agent ${declaration.agentId} declares an empty list of ontology domains: name at least one, or leave the field out`)
    const { agentId, domains, presenter } = declaration
    const guide = renderOntologyAgentGuide(compilation.graph, domains)
    const assembly = assembleOntologyAgent(this.engine, {
      agentId,
      domains,
      requestContext: this.ctx.requestContext,
      presenter,
      executionStore: this.ctx.get('ontologyStore')?.executionsOf(agentId),
      runStore: this.ctx.get('ontologyStoreRuns')?.runs(),
      logger: this.ctx.logger,
    })
    const disposers = [this.ctx.systemPrompt.section({ name: 'lyteboat:ontology', order: LYTEBOAT_ONTOLOGY_SECTION_ORDER, text: guide })]
    try {
      for (const tool of assembly.tools) disposers.push(this.ctx.toolPolicy.register(tool))
    } catch (error: unknown) {
      for (const dispose of disposers.reverse()) dispose()
      throw error
    }
    this.assemblies.set(agentId, { declaration, assembly })
    return () => {
      this.assemblies.delete(agentId)
      for (const dispose of disposers.reverse()) dispose()
    }
  }

  /**
   * One agent's executions.
   * @param agentId - the agent.
   * @returns its executions, or `undefined` when the agent names no domain.
   */
  executionsOf(agentId: string): OntologyAgentExecutions | undefined {
    return this.assemblies.get(agentId)?.assembly.executeRunner
  }

  /**
   * The entry an agent's own code (a tool, a presenter, a listener) queries the catalog through. Unlike the model's tool it finds internal nodes.
   * @param agentId - the agent.
   * @returns its query entry, or `undefined` when the agent names no domain.
   */
  queryOf(agentId: string): OntologyAgentQuery | undefined {
    return this.assemblies.get(agentId)?.assembly.codeQuery
  }

  /** Wait for the run-log rows still being written; a command calls it before it exits. */
  async settled(): Promise<void> {
    await Promise.all([...this.assemblies.values()].map(mounted => mounted.assembly.recorder.drain()))
  }

  private async deleteExpiredRuns(runStore: OntologyRunStore): Promise<void> {
    const cutoff = Date.now() - (this.ontologyConfig.runRetentionDays ?? DEFAULT_RUN_RETENTION_DAYS) * DAY_MS
    try {
      let deleted = 0
      for (let batch = await runStore.deleteRunsBefore(cutoff, RUN_CLEANUP_BATCH_ROWS); batch > 0; batch = await runStore.deleteRunsBefore(cutoff, RUN_CLEANUP_BATCH_ROWS)) deleted += batch
      if (deleted > 0) this.ctx.logger.info(`lyteboat ontology: deleted ${deleted} expired runs`)
    } catch (error: unknown) {
      this.ctx.logger.warn(`lyteboat ontology: run log cleanup failed: ${error instanceof Error ? error.name : typeof error}`)
    }
  }

  private loaded(): OntologyCompilation {
    if (this.compilation === undefined) throw new Error('@lyteboat/ontology: no ontology is loaded: give the host an ontology root (--ontology <dir>)')
    return this.compilation
  }
}
