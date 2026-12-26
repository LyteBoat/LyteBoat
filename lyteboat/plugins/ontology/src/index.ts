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
import z from '@deepseek-ai/schemastery'
import type { OntologyExecutionResult, OntologyIssue } from '@lyteboat/contracts/ontology'
import type { OntologyGraph } from './ontology-graph.ts'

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
export { OntologyRegistry } from './ontology-registry.ts'
export type { OntologyAsset, OntologyDuplicateAsset } from './ontology-registry.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    ontology: OntologyService
  }
}

export interface Config {
  /** The ontology root: each subdirectory is one domain. Absent: no ontology is loaded, and an agent that names a domain fails to mount. */
  root?: string
  /** How many candidates a search by name returns at most; default 10. */
  findLimit?: number
  /** How many entries `ontology_discover` lists at most; default 10. */
  searchLimit?: number
  /** How many days a run stays in the run log; default 90. */
  runRetentionDays?: number
}

const DEFAULT_FIND_LIMIT = 10
const DEFAULT_SEARCH_LIMIT = 10
const DEFAULT_RUN_RETENTION_DAYS = 90

const Config: z<Config> = z.object({
  root: z.string(),
  findLimit: z.natural().default(DEFAULT_FIND_LIMIT),
  searchLimit: z.natural().default(DEFAULT_SEARCH_LIMIT),
  runRetentionDays: z.natural().default(DEFAULT_RUN_RETENTION_DAYS),
})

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
  // The loader applies a class plugin's static Config, not the module's.
  static Config = Config

  constructor(ctx: Context, private readonly ontologyConfig: Config = {}) {
    super(ctx, 'ontology')
  }

  /** Whether an ontology root is configured and compiled. */
  get isLoaded(): boolean {
    return this.ontologyConfig.root !== undefined
  }

  /** @returns the compiled graph. @throws when no ontology is loaded. */
  graph(): OntologyGraph {
    throw new Error('@lyteboat/ontology: graph is not implemented')
  }

  /** @returns every finding of the checks on the loaded ontology, errors and warnings. */
  issues(): OntologyIssue[] {
    throw new Error('@lyteboat/ontology: issues is not implemented')
  }

  /**
   * One agent's executions.
   * @param agentId - the agent.
   * @returns its executions, or `undefined` when the agent names no domain.
   */
  executionsOf(agentId: string): OntologyAgentExecutions | undefined {
    throw new Error(`@lyteboat/ontology: executionsOf is not implemented (${agentId})`)
  }
}
