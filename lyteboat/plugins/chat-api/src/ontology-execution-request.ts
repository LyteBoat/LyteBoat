/**
 * The three routes a page calls about an ontology execution that waits for
 * its user, without a model in between: `POST /ontology/executions/:id/confirm`,
 * `POST /ontology/executions/:id/cancel`, and `GET /ontology/executions/:id`.
 * The two posts carry `{ agent_id, user_id }` as a JSON body, the read as
 * query parameters. The user is the request's `user_id`, as `/chat` reads it;
 * no header names one. Each answers the execution's result as the engine
 * returns it, or a refusal: an unknown agent, an agent without an ontology,
 * and an execution that does not exist or is another user's all answer 404.
 * @module @lyteboat/chat-api/ontology-execution-request
 */

import { z } from 'zod'
import type { OntologyExecutionResult } from '@lyteboat/contracts/ontology'
import type { OntologyAgentExecutions } from '@lyteboat/ontology'
import { ChatApiError } from './chat-request.ts'

/** The path the three routes sit under. */
export const ONTOLOGY_EXECUTIONS_PATH = '/ontology/executions'

/** What a caller asks about one execution: to confirm it, to cancel it, or how it stands. */
export type OntologyExecutionDecision = 'confirm' | 'cancel' | 'status'

/** One call of the three routes, or of the Studio on its signed-in account's behalf. */
export interface OntologyExecutionRequest {
  executionId: string
  decision: OntologyExecutionDecision
  agentId: string
  /** The user the execution must belong to. */
  userId: string
}

const ontologyExecutionCallerSchema = z.strictObject({
  agent_id: z.string().min(1),
  user_id: z.string().min(1),
})

function ontologyExecutionCallerOf(raw: unknown): Pick<OntologyExecutionRequest, 'agentId' | 'userId'> {
  const parsed = ontologyExecutionCallerSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const at = issue === undefined || issue.path.length === 0 ? '' : `${issue.path.join('.')}: `
    throw new ChatApiError('invalid_request', `${at}${issue?.message ?? 'invalid request'}`)
  }
  return { agentId: parsed.data.agent_id, userId: parsed.data.user_id }
}

/** One of the three routes, as a request target names it. */
interface OntologyExecutionRoute {
  executionId: string
  decision: OntologyExecutionDecision
  /** The method the route answers: `GET` reads, `POST` decides. */
  method: 'GET' | 'POST'
  query: URLSearchParams
}

/**
 * Which execution and which decision a request target names.
 * @param url - the request target, path and query.
 * @returns the route.
 * @throws ChatApiError `execution_not_found` for another path under the prefix, `invalid_request` for an execution id that cannot be decoded.
 */
export function ontologyExecutionRouteOf(url: string): OntologyExecutionRoute {
  const target = new URL(url, 'http://chat-api.invalid')
  const segments = target.pathname.slice(ONTOLOGY_EXECUTIONS_PATH.length).split('/').slice(1)
  const [encodedId = '', action] = segments
  const decision = action === undefined ? 'status' : action === 'confirm' || action === 'cancel' ? action : undefined
  if (encodedId === '' || decision === undefined || segments.length > 2) throw new ChatApiError('execution_not_found', `no route ${target.pathname}`)
  let executionId: string
  try {
    executionId = decodeURIComponent(encodedId)
  } catch {
    // decodeURIComponent throws only for a malformed escape.
    throw new ChatApiError('invalid_request', 'the execution id is not URL-encoded text')
  }
  return { executionId, decision, method: decision === 'status' ? 'GET' : 'POST', query: target.searchParams }
}

/**
 * Read who calls a route: the query of a read, the JSON body of a decision.
 * @param route - the route the request target named.
 * @param readBody - reads the request's body as text; called for the two posts only.
 * @returns the request.
 * @throws ChatApiError `invalid_request` naming the first problem.
 */
export async function readOntologyExecutionRequest(route: OntologyExecutionRoute, readBody: () => Promise<string>): Promise<OntologyExecutionRequest> {
  const { executionId, decision } = route
  if (decision === 'status') return { executionId, decision, ...ontologyExecutionCallerOf(Object.fromEntries(route.query)) }
  const text = await readBody()
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    // JSON.parse throws only for text that is not JSON.
    throw new ChatApiError('invalid_request', 'the body is not JSON')
  }
  return { executionId, decision, ...ontologyExecutionCallerOf(raw) }
}

/**
 * Carry one decision to an agent's executions.
 * @param executions - the agent's executions, or `undefined` when it has no ontology.
 * @param request - the execution, the decision, and the user.
 * @returns the execution's result, whatever its status but `invalid`.
 * @throws ChatApiError `execution_not_found` when the agent has no ontology, or the execution does not exist or is another user's.
 */
export async function decideOntologyExecution(executions: OntologyAgentExecutions | undefined, request: OntologyExecutionRequest): Promise<OntologyExecutionResult> {
  if (executions === undefined) throw new ChatApiError('execution_not_found', `agent ${JSON.stringify(request.agentId)} has no ontology`)
  const result = await executions[request.decision](request.executionId, request.userId)
  if (result.status === 'invalid') throw new ChatApiError('execution_not_found', result.reason)
  return result
}
