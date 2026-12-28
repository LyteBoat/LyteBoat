/**
 * The pages' client of `/api/studio`: one method per endpoint the pages
 * call, typed by `@lyteboat/contracts/studio` and, for the flywheel's
 * endpoints, `@lyteboat/contracts/studio-flywheel` (types only, so no schema
 * code reaches the browser). The bearer token is the one the auth context holds; a
 * 401 on anything but a login tells the auth context the sign-in is gone.
 * @module @lyteboat/studio-web/client/studio-api-client
 */

import type {
  StudioAgentRunOverview,
  StudioAgentsAnswer,
  StudioAuthConfigAnswer,
  StudioChatRequest,
  StudioErrorAnswer,
  StudioErrorCode,
  StudioErroredSessionsAnswer,
  StudioEvalCasesAnswer,
  StudioEvalCompareAnswer,
  StudioEvalRun,
  StudioEvalRunDeleted,
  StudioEvalRunDetail,
  StudioEvalRunRequest,
  StudioEvalRunsAnswer,
  StudioFleetEvalSummary,
  StudioFleetOverview,
  StudioGrant,
  StudioGrantRequest,
  StudioLoginAnswer,
  StudioLoginRequest,
  StudioOntologyDecisionAnswer,
  StudioOntologyPageAnswer,
  StudioOntologyRecentRunsAnswer,
  StudioOntologyRunsAnswer,
  StudioPrincipal,
  StudioRole,
  StudioSessionDetail,
  StudioSessionFindAnswer,
  StudioSessionRaw,
  StudioSessionTurnStatus,
  StudioSessionsAnswer,
  StudioSkillDetail,
  StudioSkillDiagnosticsAnswer,
  StudioSkillsAnswer,
  StudioSkillUpdateAnswer,
  StudioSkillUpdateRequest,
  StudioSystemAnswer,
  StudioTimeZoneAnswer,
  StudioToolsAnswer,
  StudioTraceLinkAnswer,
  StudioUsersAnswer,
} from '@lyteboat/contracts/studio'
import type {
  StudioFlywheelAgentsAnswer,
  StudioFlywheelAlignment,
  StudioFlywheelAvailability,
  StudioFlywheelCalendar,
  StudioFlywheelDemandMergeAnswer,
  StudioFlywheelDemandMergeRequest,
  StudioFlywheelDemands,
  StudioFlywheelFleetSummary,
  StudioFlywheelGate,
  StudioFlywheelPaths,
  StudioFlywheelReportAnswer,
  StudioFlywheelReportGenerateAnswer,
  StudioFlywheelReportGenerateRequest,
  StudioFlywheelSessionScores,
  StudioFlywheelStatus,
  StudioFlywheelTrends,
} from '@lyteboat/contracts/studio-flywheel'
import type { StudioDayRange } from './studio-days.ts'

/** A call the Studio refused, or one that did not reach it. */
class StudioApiCallError extends Error {
  constructor(readonly status: number, readonly code: StudioErrorCode | 'unreachable', message: string) {
    super(message)
  }
}

const studioApiSession: { token: string | undefined; unauthorized: () => void } = { token: undefined, unauthorized: () => {} }

/**
 * Set the token calls carry and what a 401 does.
 * @param token - the bearer token; undefined for gateway or anonymous access.
 * @param unauthorized - called when a call other than a login answers 401.
 */
export function configureStudioApi(token: string | undefined, unauthorized: () => void): void {
  studioApiSession.token = token
  studioApiSession.unauthorized = unauthorized
}

async function studioErrorOf(response: Response): Promise<StudioApiCallError> {
  try {
    const { error } = await response.json() as StudioErrorAnswer
    return new StudioApiCallError(response.status, error.code, error.message)
  } catch {
    return new StudioApiCallError(response.status, 'internal', `HTTP ${String(response.status)}`)
  }
}

async function studioCall<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, signingIn = false, extraHeaders: Record<string, string> = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/studio/${path}`, {
      method,
      headers: {
        ...studioApiSession.token === undefined ? {} : { authorization: `Bearer ${studioApiSession.token}` },
        ...body === undefined ? {} : { 'content-type': 'application/json' },
        ...extraHeaders,
      },
      ...body === undefined ? {} : { body: JSON.stringify(body) },
    })
  } catch (error: unknown) {
    throw new StudioApiCallError(0, 'unreachable', `the Studio did not answer: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response.ok) {
    if (response.status === 401 && !signingIn) studioApiSession.unauthorized()
    throw await studioErrorOf(response)
  }
  return await response.json() as T
}

/** POST a request whose answer is an event stream; a refusal throws as a JSON call's does. */
async function studioStream(path: string, body: unknown, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  let response: Response
  try {
    response = await fetch(`/api/studio/${path}`, {
      method: 'POST',
      headers: {
        ...studioApiSession.token === undefined ? {} : { authorization: `Bearer ${studioApiSession.token}` },
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal,
    })
  } catch (error: unknown) {
    if (signal.aborted) throw error
    throw new StudioApiCallError(0, 'unreachable', `the Studio did not answer: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response.ok || response.body === null) {
    if (response.status === 401) studioApiSession.unauthorized()
    throw await studioErrorOf(response)
  }
  return response.body
}

/** One page of the Users table. */
interface StudioUsersQuery {
  text: string
  role: StudioRole | undefined
  limit: number
  offset: number
}

function usersQueryString(query: StudioUsersQuery): string {
  const params = new URLSearchParams({ limit: String(query.limit), offset: String(query.offset) })
  if (query.text !== '') params.set('text', query.text)
  if (query.role !== undefined) params.set('role', query.role)
  return params.toString()
}

/**
 * A page of an agent's sessions: the window on `updatedAt` (epoch ms), one owner (`user:alice`), and the page. With
 * `status`, only sessions that have such a turn, and the window is on when that turn started.
 */
type StudioSessionsQuery = {
  status?: readonly StudioSessionTurnStatus[]
  since?: number
  until?: number
  owner?: string
  limit?: number
  offset?: number
}

/** A page of a search of an agent's sessions: the text (1 to 200 characters), and the conditions of {@link StudioSessionsQuery}. */
type StudioSessionsFindQuery = {
  q: string
  status?: readonly StudioSessionTurnStatus[]
  since?: number
  until?: number
  limit?: number
  offset?: number
}

function studioQueryString(query: { [key: string]: string | number | readonly string[] | undefined }): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && String(value) !== '') params.set(key, String(value))
  }
  return params.toString()
}

function studioAgentPath(agentId: string): string {
  return `agents/${encodeURIComponent(agentId)}`
}

function studioDashboardAgentPath(agentId: string): string {
  return `dashboard/${studioAgentPath(agentId)}`
}

function studioDaysQuery({ fromDay, toDay }: StudioDayRange, limit?: number): string {
  return studioQueryString({ from: fromDay, to: toDay, limit })
}

function studioSkillPath(agentId: string, name: string): string {
  return `${studioAgentPath(agentId)}/skills/${encodeURIComponent(name)}`
}

function studioSessionPath(agentId: string, sessionId: string): string {
  return `${studioAgentPath(agentId)}/sessions/${encodeURIComponent(sessionId)}`
}

function studioEvalRunPath(runId: string): string {
  return `evals/runs/${encodeURIComponent(runId)}`
}

function studioFlywheelDaysQuery(agentId: string, { fromDay, toDay }: StudioDayRange): string {
  return studioQueryString({ agent: agentId, from: fromDay, to: toDay })
}

/** Which recent ontology runs to list: one action's executions, or the runs that did not get through one line. */
export type StudioOntologyRecentScope = { action: string } | { source: string; kind: string; target: string }

/** The endpoints the pages call. */
export const studioApi = {
  authConfig: () => studioCall<StudioAuthConfigAnswer>('GET', 'auth/config'),
  login: (request: StudioLoginRequest) => studioCall<StudioLoginAnswer>('POST', 'auth/login', request, true),
  session: () => studioCall<StudioPrincipal>('GET', 'auth/session', undefined, true),
  logout: () => studioCall<Record<string, never>>('POST', 'auth/logout', {}, true),
  agents: () => studioCall<StudioAgentsAnswer>('GET', 'agents'),
  users: (query: StudioUsersQuery) => studioCall<StudioUsersAnswer>('GET', `users?${usersQueryString(query)}`),
  grant: (request: StudioGrantRequest) => studioCall<StudioGrant>('POST', 'users', request),
  revoke: (userId: string) => studioCall<StudioGrant>('DELETE', `users/${encodeURIComponent(userId)}`),
  system: () => studioCall<StudioSystemAnswer>('GET', 'system/properties'),
  traceLink: () => studioCall<StudioTraceLinkAnswer>('GET', 'config/trace-link'),
  /** The zone the Studio's days are counted in. */
  timeZone: () => studioCall<StudioTimeZoneAnswer>('GET', 'config/time-zone'),
  skills: (agentId: string) => studioCall<StudioSkillsAnswer>('GET', `${studioAgentPath(agentId)}/skills`),
  skill: (agentId: string, name: string) => studioCall<StudioSkillDetail>('GET', studioSkillPath(agentId, name)),
  /** A hot-fix (admins), refused with `precondition_failed` when the file is no longer the one `sha256` names. */
  updateSkill: (agentId: string, name: string, request: StudioSkillUpdateRequest, sha256: string) =>
    studioCall<StudioSkillUpdateAnswer>('PUT', studioSkillPath(agentId, name), request, false, { 'if-match': sha256 }),
  diagnoseSkill: (agentId: string, name: string) => studioCall<StudioSkillDiagnosticsAnswer>('POST', `${studioSkillPath(agentId, name)}/diagnostics`),
  tools: (agentId: string) => studioCall<StudioToolsAnswer>('GET', `${studioAgentPath(agentId)}/tools`),
  /** Newest first by `updatedAt`; eval sessions are never listed. */
  sessions: (agentId: string, query: StudioSessionsQuery) =>
    studioCall<StudioSessionsAnswer>('GET', `${studioAgentPath(agentId)}/sessions?${studioQueryString(query)}`),
  findSessions: (agentId: string, query: StudioSessionsFindQuery) =>
    studioCall<StudioSessionFindAnswer>('GET', `${studioAgentPath(agentId)}/sessions/find?${studioQueryString(query)}`),
  /** Named apart from `session`, which reads the sign-in. */
  sessionDetail: (agentId: string, sessionId: string) => studioCall<StudioSessionDetail>('GET', studioSessionPath(agentId, sessionId)),
  sessionRaw: (agentId: string, sessionId: string) => studioCall<StudioSessionRaw>('GET', `${studioSessionPath(agentId, sessionId)}/raw`),
  /** Days (`YYYY-MM-DD`), both ends included; `invalid_request` for a malformed, reversed, or too long range, as the two below. */
  fleetOverview: (range: StudioDayRange) => studioCall<StudioFleetOverview>('GET', `dashboard/overview?${studioDaysQuery(range)}`),
  agentRuns: (agentId: string, range: StudioDayRange) => studioCall<StudioAgentRunOverview>('GET', `${studioDashboardAgentPath(agentId)}/runs?${studioDaysQuery(range)}`),
  /** The latest error first; the server picks how many when `limit` is absent. */
  erroredSessions: (agentId: string, range: StudioDayRange, limit?: number) =>
    studioCall<StudioErroredSessionsAnswer>('GET', `${studioDashboardAgentPath(agentId)}/errored-sessions?${studioDaysQuery(range, limit)}`),
  /** Editors and admins: one message from the dock; the stream is the turn's enterprise frames. */
  chat: (agentId: string, request: StudioChatRequest, signal: AbortSignal) => studioStream(`${studioAgentPath(agentId)}/chat`, request, signal),
  evalCases: (agentId: string) => studioCall<StudioEvalCasesAnswer>('GET', `${studioAgentPath(agentId)}/evals/cases`),
  fleetEvalSummary: () => studioCall<StudioFleetEvalSummary>('GET', 'evals/fleet-summary'),
  /** Newest first. */
  evalRuns: (agentId: string) => studioCall<StudioEvalRunsAnswer>('GET', `evals/runs?${studioQueryString({ agent: agentId })}`),
  /** `cases` stays empty until the run is written. */
  evalRun: (runId: string) => studioCall<StudioEvalRunDetail>('GET', studioEvalRunPath(runId)),
  /** A is the baseline. */
  compareEvalRuns: (a: string, b: string) => studioCall<StudioEvalCompareAnswer>('GET', `evals/compare?${studioQueryString({ a, b })}`),
  /** Editors and admins; refused with `conflict` while the agent already runs one, or two runs are running. */
  startEvalRun: (request: StudioEvalRunRequest) => studioCall<StudioEvalRun>('POST', 'evals/runs', request),
  /** Editors and admins; `conflict` when the run is not running. */
  stopEvalRun: (runId: string) => studioCall<StudioEvalRun>('POST', `${studioEvalRunPath(runId)}/stop`),
  /** Editors and admins; `conflict` while the run is running. */
  deleteEvalRun: (runId: string) => studioCall<StudioEvalRunDeleted>('DELETE', studioEvalRunPath(runId)),
  /** Whether the Studio shows the flywheel; the calls below are refused with `not_found` while it does not. */
  flywheelGate: () => studioCall<StudioFlywheelGate>('GET', 'config/flywheel'),
  flywheelAgents: () => studioCall<StudioFlywheelAgentsAnswer>('GET', 'flywheel/agents'),
  /** `not_found` for an agent the flywheel does not know, as every call below that names one. */
  flywheelAvailability: (agentId: string) => studioCall<StudioFlywheelAvailability>('GET', `flywheel/availability?${studioQueryString({ agent: agentId })}`),
  flywheelStatus: (agentId: string, day: string) => studioCall<StudioFlywheelStatus>('GET', `flywheel/status?${studioQueryString({ agent: agentId, day })}`),
  /** Days in the agent's time zone, both ends included, as the two below. */
  flywheelAlignment: (agentId: string, range: StudioDayRange) => studioCall<StudioFlywheelAlignment>('GET', `flywheel/alignment?${studioFlywheelDaysQuery(agentId, range)}`),
  flywheelPaths: (agentId: string, range: StudioDayRange) => studioCall<StudioFlywheelPaths>('GET', `flywheel/paths?${studioFlywheelDaysQuery(agentId, range)}`),
  flywheelDemands: (agentId: string, range: StudioDayRange) => studioCall<StudioFlywheelDemands>('GET', `flywheel/demands?${studioFlywheelDaysQuery(agentId, range)}`),
  /** Editors and admins; `not_found` when the candidate is gone or already merged, `conflict` when it cannot merge into the target. */
  mergeFlywheelDemand: (request: StudioFlywheelDemandMergeRequest) => studioCall<StudioFlywheelDemandMergeAnswer>('POST', 'flywheel/demands/merge', request),
  /** The days ending at `day`, oldest first. */
  flywheelTrends: (agentId: string, day: string) => studioCall<StudioFlywheelTrends>('GET', `flywheel/trends?${studioQueryString({ agent: agentId, day })}`),
  /** `month` is `YYYY-MM`. */
  flywheelCalendar: (agentId: string, month: string) => studioCall<StudioFlywheelCalendar>('GET', `flywheel/calendar?${studioQueryString({ agent: agentId, month })}`),
  flywheelReport: (agentId: string, day: string) => studioCall<StudioFlywheelReportAnswer>('GET', `flywheel/reports?${studioQueryString({ agent: agentId, day })}`),
  /** Editors and admins; `conflict` when the revision is stale or an attempt is pending, `precondition_failed` when no scoring process serves the agent. */
  generateFlywheelReport: (request: StudioFlywheelReportGenerateRequest) => studioCall<StudioFlywheelReportGenerateAnswer>('POST', 'flywheel/reports/generate', request),
  /** Days of the Studio's time zone, both ends included. */
  flywheelFleetSummary: (range: StudioDayRange) => studioCall<StudioFlywheelFleetSummary>('GET', `flywheel/fleet-summary?${studioDaysQuery(range)}`),
  flywheelSessionScores: (agentId: string, sessionId: string, offset = 0) =>
    studioCall<StudioFlywheelSessionScores>('GET', `flywheel/${studioSessionPath(agentId, sessionId)}/evaluations?${studioQueryString({ offset })}`),
  /** The whole ontology at once; `version` is empty when the Studio has none. */
  ontologyPage: () => studioCall<StudioOntologyPageAnswer>('GET', 'ontology/page'),
  /** `since` is epoch ms. */
  ontologyRuns: (domain: string, since: number) => studioCall<StudioOntologyRunsAnswer>('GET', `ontology/runs?${studioQueryString({ domain, since: String(since) })}`),
  ontologyRecentRuns: (domain: string, since: number, scope: StudioOntologyRecentScope) =>
    studioCall<StudioOntologyRecentRunsAnswer>('GET', `ontology/runs/recent?${studioQueryString({ domain, since: String(since), ...scope })}`),
  /** Editors and admins: confirm or cancel an execution that waits for the account that chatted; `needs_confirmation` in the answer means it still waits. */
  decideOntologyExecution: (agentId: string, executionId: string, decision: 'confirm' | 'cancel') =>
    studioCall<StudioOntologyDecisionAnswer>('POST', `${studioAgentPath(agentId)}/ontology/executions/${encodeURIComponent(executionId)}/${decision}`, {}),
}

/** Why a caught error's Studio call was refused; undefined for an error that did not come from a call. */
export function studioErrorCode(error: unknown): StudioErrorCode | 'unreachable' | undefined {
  return error instanceof StudioApiCallError ? error.code : undefined
}

/** A caught error's message, for a page's error banner. */
export function studioErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
