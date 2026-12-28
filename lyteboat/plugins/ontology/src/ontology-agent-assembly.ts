/**
 * What runs on a compiled ontology. The engine is the part every agent
 * shares: one instance of each data provider and each gateway, and the query
 * runner over them. An agent's assembly is its own part: the three tools,
 * which see only the domains the agent names, and the runner behind its
 * confirm, cancel, and status entries.
 * @module @lyteboat/ontology/ontology-agent-assembly
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { OntologyExecutionStore, OntologyRunStore } from '@lyteboat/contracts/ontology'
import { OntologyAgentQuery } from './ontology-agent-query.ts'
import type { OntologyCompilation } from './ontology-compiler.ts'
import { OntologyDiscoverRunner } from './ontology-discover-runner.ts'
import { createOntologyDiscoverTool } from './ontology-discover-tool.ts'
import { OntologyExecuteRunner } from './ontology-execute-runner.ts'
import { createOntologyExecuteTool } from './ontology-execute-tool.ts'
import type { OntologyExecuteToolCaller } from './ontology-execute-tool.ts'
import type { OntologyGraph } from './ontology-graph.ts'
import { OntologyQueryRunner } from './ontology-query-runner.ts'
import { createOntologyQueryTool } from './ontology-query-tool.ts'
import type { OntologyRegistry } from './ontology-registry.ts'
import type { OntologyResultPresenter } from './ontology-result-presenter.ts'
import { OntologyRunRecorder } from './ontology-run-recorder.ts'
import { ontologyActorOfAgent } from './ontology-tool-result.ts'
import type { OntologyRequestContextReader } from './ontology-tool-result.ts'

/** Where the engine reports a provider, a rule, or a submit function that failed. */
interface OntologyEngineLogger {
  warn(message: string): void
  error(message: string): void
}

/** A loaded ontology that can run: the graph, the registry, the query runner, and the gateway instances by asset id. */
export interface OntologyEngine {
  readonly graph: OntologyGraph
  readonly registry: OntologyRegistry
  readonly queryRunner: OntologyQueryRunner
  readonly gateways: ReadonlyMap<string, unknown>
}

/** A provider or a gateway is declared on a class without constructor parameters; the engine makes its one instance. */
function instanceOf(declared: object): object {
  return Reflect.construct(declared as new () => object, [])
}

/**
 * Make a checked ontology runnable: one instance of each data provider and
 * each gateway, shared by every agent.
 * @param compilation - a compilation without errors.
 * @param engineSettings - the candidate limit of a search by name, and the logger.
 * @returns the engine.
 * @throws when the compilation has errors, or a provider or gateway class cannot be constructed.
 */
export function loadOntologyEngine(compilation: OntologyCompilation, engineSettings: { findLimit?: number; logger?: OntologyEngineLogger } = {}): OntologyEngine {
  compilation.requireLoadable()
  const { graph, registry } = compilation
  const providers = registry.assets('provider').map(provider => instanceOf(provider.declared))
  const queryRunner = new OntologyQueryRunner(registry, providers, {
    ...engineSettings.findLimit === undefined ? {} : { findLimit: engineSettings.findLimit },
    ...engineSettings.logger === undefined ? {} : { logger: engineSettings.logger },
  })
  const gateways = new Map(registry.assets('gateway').map(gateway => [gateway.assetId, instanceOf(gateway.declared)]))
  return { graph, registry, queryRunner, gateways }
}

/** The part of `@lyteboat/request-context` an agent's tools read. */
interface OntologyAgentRequestContext extends OntologyRequestContextReader {
  /** The latest request's number in its session. */
  requestCountOf(agent: Agent): number
}

/** What one agent's assembly is made from. */
interface OntologyAgentAssemblyParts {
  readonly agentId: string
  /** The domains the agent names; its tools see no other. */
  readonly domains: readonly string[]
  readonly requestContext: OntologyAgentRequestContext
  /** The agent's presenter, if it has one. */
  readonly presenter?: OntologyResultPresenter | undefined
  /** The agent's execution ledger; absent, a submit answers `disabled`. */
  readonly executionStore?: OntologyExecutionStore | undefined
  /** The run log; absent, no run is recorded. */
  readonly runStore?: OntologyRunStore | undefined
  readonly logger?: OntologyEngineLogger | undefined
}

/** One agent on the ontology: its tools, the entry its own code queries through, and the runner its executions go through. */
export interface OntologyAgentAssembly {
  readonly tools: readonly ToolDefinition[]
  /** For the agent's own code: it finds internal nodes too, and its queries are logged as the code's. */
  readonly codeQuery: OntologyAgentQuery
  readonly executeRunner: OntologyExecuteRunner
  /** Writes the agent's runs; drained before the process exits. */
  readonly recorder: OntologyRunRecorder
}

/**
 * Assemble one agent on the engine. Internal nodes are hidden from all three
 * tools: the model neither finds them nor reads their names.
 * @param engine - the loaded ontology.
 * @param parts - the agent, its domains, and what its tools read and write.
 * @returns the agent's tools and its execute runner.
 * @throws when a domain is not one of the ontology's.
 */
export function assembleOntologyAgent(engine: OntologyEngine, parts: OntologyAgentAssemblyParts): OntologyAgentAssembly {
  const { graph } = engine
  const { agentId, domains, requestContext, presenter, logger } = parts
  const recorder = new OntologyRunRecorder(graph, agentId, parts.runStore, logger)
  const discoverRunner = new OntologyDiscoverRunner(graph, domains, true)
  const agentQuery = new OntologyAgentQuery(engine, domains, { hideInternal: true, recorder, runSource: 'query' })
  const executeRunner = new OntologyExecuteRunner(engine, parts.executionStore, recorder, { agentId, ...logger === undefined ? {} : { log: logger } })
  const callerOf = (exec: ToolRunContext): OntologyExecuteToolCaller => {
    const sessionId = exec.agent === undefined ? '' : String(exec.agent.session.id)
    return {
      actor: ontologyActorOfAgent(exec.agent, requestContext),
      sessionId,
      // One request of the session: a submit the model repeats inside it is the same execution.
      requestScope: `${sessionId}:${exec.agent === undefined ? 0 : requestContext.requestCountOf(exec.agent)}`,
    }
  }
  return {
    tools: [
      createOntologyDiscoverTool(discoverRunner, { presenter, ...logger === undefined ? {} : { logger } }),
      createOntologyQueryTool(agentQuery, { requestContext, ...presenter === undefined ? {} : { presenter }, ...logger === undefined ? {} : { logger } }),
      createOntologyExecuteTool(graph, executeRunner, domains, { callerOf, ...presenter === undefined ? {} : { presenter }, ...logger === undefined ? {} : { logger } }),
    ],
    codeQuery: new OntologyAgentQuery(engine, domains, { recorder, runSource: 'code' }),
    executeRunner,
    recorder,
  }
}
