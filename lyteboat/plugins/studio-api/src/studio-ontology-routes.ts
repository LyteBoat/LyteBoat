/**
 * The ontology's endpoints. Any signed-in role reads `ontology/page` (the
 * whole compiled ontology at once; the page picks what to draw), `ontology/runs`
 * (one domain's executions and queries since a time, and how often each line
 * of the graph was walked), and `ontology/runs/recent` (the latest few). A
 * Studio without an ontology answers an empty page; one without a run log
 * answers `recording: false`. An editor confirms or cancels an execution that
 * waits for them in the chat dock, as the account that chatted: the dock's
 * sessions are owned by that account, so its id is the execution's user.
 * @module @lyteboat/studio-api/studio-ontology-routes
 */

import type { StudioOntologyPageAnswer, StudioOntologyRecentRunsAnswer } from '@lyteboat/contracts/studio'
import type OntologyService from '@lyteboat/ontology'
import type { OntologyAgentExecutions, OntologyGraph } from '@lyteboat/ontology'
import type OntologyStoreRunsService from '@lyteboat/ontology-store/runs'
import { StudioApiError, type StudioApiCall, type StudioApiRoute } from './studio-api-router.ts'
import type { StudioAudit } from './studio-audit.ts'
import { studioCallerOf } from './studio-auth-routes.ts'
import { STUDIO_ONTOLOGY_PAGE_EMPTY, studioOntologyPageOf } from './studio-ontology-page.ts'
import { STUDIO_ONTOLOGY_RUNS_NOT_RECORDING, studioOntologyRecentActionRuns, studioOntologyRecentLineRuns, studioOntologyRuns } from './studio-ontology-runs.ts'

/** The services the ontology's endpoints answer from, each absent while it is not mounted. */
export interface StudioOntologyServices {
  ontology: OntologyService | undefined
  runs: OntologyStoreRunsService | undefined
}

function domainOf(query: URLSearchParams): string {
  const domain = query.get('domain') ?? ''
  if (domain === '') throw new StudioApiError('invalid_request', 'domain must name a domain')
  return domain
}

function sinceOf(query: URLSearchParams): number {
  const text = query.get('since') ?? ''
  if (!/^\d{1,15}$/u.test(text)) throw new StudioApiError('invalid_request', 'since must be a time in epoch milliseconds')
  return Number(text)
}

function executionsOf({ ontology }: StudioOntologyServices, call: StudioApiCall): OntologyAgentExecutions {
  const agentId = call.params['id'] ?? ''
  const executions = ontology?.isLoaded === true ? ontology.executionsOf(agentId) : undefined
  if (executions === undefined) throw new StudioApiError('not_found', `agent ${agentId} has no ontology executions`)
  return executions
}

/**
 * The routes.
 * @param services - reads the ontology service and the run log as they are mounted now.
 * @param audit - the Studio's audit log, which records each decision.
 */
export function studioOntologyRoutes(services: () => StudioOntologyServices, audit: StudioAudit): StudioApiRoute[] {
  // The graph does not change while its service lives, so its page is laid out once.
  const pages = new WeakMap<OntologyGraph, StudioOntologyPageAnswer>()
  const loadedGraph = (): { graph: OntologyGraph; ontology: OntologyService } | undefined => {
    const { ontology } = services()
    return ontology?.isLoaded === true ? { graph: ontology.graph(), ontology } : undefined
  }
  const decisionRoute = (decision: 'confirm' | 'cancel'): StudioApiRoute => ({
    method: 'POST', path: `agents/:id/ontology/executions/:executionId/${decision}`, access: 'editor',
    handle: async (call) => {
      const actor = studioCallerOf(call).userId
      const executionId = call.params['executionId'] ?? ''
      const executions = executionsOf(services(), call)
      void audit.record({ actor, action: `ontology.${decision}`, agent: call.params['id'] ?? '', execution: executionId })
      return decision === 'confirm' ? executions.confirm(executionId, actor) : executions.cancel(executionId, actor)
    },
  })
  return [
    {
      method: 'GET', path: 'ontology/page', access: 'viewer',
      handle: () => {
        const loaded = loadedGraph()
        if (loaded === undefined) return STUDIO_ONTOLOGY_PAGE_EMPTY
        const page = pages.get(loaded.graph) ?? studioOntologyPageOf(loaded.graph, loaded.ontology.issues())
        pages.set(loaded.graph, page)
        return page
      },
    },
    {
      method: 'GET', path: 'ontology/runs', access: 'viewer',
      handle: (call) => {
        const domain = domainOf(call.query)
        const since = sinceOf(call.query)
        const graph = loadedGraph()?.graph
        const { runs } = services()
        return graph === undefined || runs === undefined ? STUDIO_ONTOLOGY_RUNS_NOT_RECORDING : studioOntologyRuns(runs.runs(), graph, domain, since)
      },
    },
    {
      method: 'GET', path: 'ontology/runs/recent', access: 'viewer',
      handle: async (call): Promise<StudioOntologyRecentRunsAnswer> => {
        const domain = domainOf(call.query)
        const since = sinceOf(call.query)
        const { runs } = services()
        if (runs === undefined) return { runs: [] }
        const action = call.query.get('action') ?? ''
        if (action !== '') return { runs: await studioOntologyRecentActionRuns(runs.runs(), domain, since, action) }
        const line = { source: call.query.get('source') ?? '', kind: call.query.get('kind') ?? '', target: call.query.get('target') ?? '' }
        return { runs: await studioOntologyRecentLineRuns(runs.runs(), domain, since, line) }
      },
    },
    decisionRoute('confirm'),
    decisionRoute('cancel'),
  ]
}
