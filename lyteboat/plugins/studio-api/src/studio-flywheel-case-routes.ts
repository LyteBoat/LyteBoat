/**
 * The endpoints that turn an issue into an eval case, for an editor or an
 * admin. `flywheel/issues/:id/case-draft` answers the draft of an issue's
 * case, redacted: read off the session log, or the model's once that is
 * ready; it holds the names of the request context the case needs and never
 * a value. `POST flywheel/issues/case-drafts` queues the model's draft of
 * several issues for the scoring process. `POST flywheel/issues/cases` writes
 * each case into the agent's `evals/` directory, one file per case, after
 * redacting its texts and refusing a context value a redaction would match;
 * a file the eval runner does not accept is removed again. An issue gets one
 * case: an existing file is never replaced. Every change is written to the
 * audit log.
 * @module @lyteboat/studio-api/studio-flywheel-case-routes
 */

import { randomBytes } from 'node:crypto'
import { basename } from 'node:path'
import type { JsonValue } from '@lyteboat/contracts'
import { FLYWHEEL_CASE_PRIOR_TURNS, FLYWHEEL_ISSUE_ACTION_STATUSES } from '@lyteboat/contracts/flywheel'
import type { FlywheelCaseDraft, FlywheelIssue, FlywheelIssueStatus, FlywheelTurnMaterial } from '@lyteboat/contracts/flywheel'
import type { StudioEvalExpect } from '@lyteboat/contracts/studio'
import {
  studioFlywheelCaseDraftsRequestSchema, studioFlywheelCaseWriteRequestSchema,
  type StudioFlywheelCaseDraftAnswer, type StudioFlywheelCaseDraftsAnswer, type StudioFlywheelCaseWrite, type StudioFlywheelCaseWriteAnswer,
} from '@lyteboat/contracts/studio-flywheel'
import { StudioApiError, type StudioApiCall, type StudioApiRoute } from './studio-api-router.ts'
import { studioCallerOf, studioRequestOf } from './studio-auth-routes.ts'
import { redactStudioFlywheelCaseTexts, studioFlywheelCaseDraftOf } from './studio-flywheel-case-draft.ts'
import { removeStudioFlywheelCaseFile, writeStudioFlywheelCaseFile } from './studio-flywheel-case-file.ts'
import { assertStudioFlywheelAgentScorable, studioFlywheelAgentIdOf, studioFlywheelAgentOf } from './studio-flywheel-query.ts'
import { redactStudioFlywheelText, type StudioFlywheelRedactions } from './studio-flywheel-redaction.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'
import { settledAgentOf } from './studio-workspace-routes.ts'

type StudioFlywheelCaseServices = Pick<StudioFlywheelServices, 'agents' | 'issues' | 'cases' | 'catalog' | 'sessions' | 'records' | 'redactions' | 'audit' | 'workerStaleMs'>

type StudioFlywheelCaseWritten = StudioFlywheelCaseWriteAnswer['cases'][number]

const CONVERTIBLE_STATUSES: readonly FlywheelIssueStatus[] = FLYWHEEL_ISSUE_ACTION_STATUSES.convert

/** @returns why the issue gets no eval case now, or undefined when it may get one. */
function unconvertibleReasonOf(issue: FlywheelIssue): string | undefined {
  if (issue.caseId !== undefined) return `issue ${issue.id} already has the eval case ${issue.caseId}; an issue gets one case`
  if (!CONVERTIBLE_STATUSES.includes(issue.status)) return `issue ${issue.id} is ${issue.status}; an eval case is written from an issue that is ${CONVERTIBLE_STATUSES.join(' or ')}`
  return undefined
}

function turnMaterialOf(services: StudioFlywheelCaseServices, issue: FlywheelIssue): Promise<FlywheelTurnMaterial | undefined> {
  const { agentId, sessionId, turn } = issue
  return services.sessions.turnMaterial({ agentId, sessionId, turn }, { prior: FLYWHEEL_CASE_PRIOR_TURNS, nextQuestion: false })
}

function logGoneMessage(issue: FlywheelIssue): string {
  return `the log of session ${issue.sessionId} no longer holds turn ${String(issue.turn)}, so no eval case can be drafted from it`
}

function redactedDraftOf(draft: FlywheelCaseDraft, redactions: StudioFlywheelRedactions): FlywheelCaseDraft {
  return { ...draft, ...redactStudioFlywheelCaseTexts(draft, redactions) }
}

async function flywheelCaseDraft(services: StudioFlywheelCaseServices, call: StudioApiCall): Promise<StudioFlywheelCaseDraftAnswer> {
  const agentId = studioFlywheelAgentIdOf(call.query)
  const issueId = call.params['id'] ?? ''
  await studioFlywheelAgentOf(services.agents, agentId)
  const issue = await services.issues.read(agentId, issueId)
  if (issue === undefined) throw new StudioApiError('not_found', `agent ${agentId} has no issue ${issueId}`)
  const unconvertible = unconvertibleReasonOf(issue)
  if (unconvertible !== undefined) throw new StudioApiError('conflict', unconvertible)
  const { caseDraft } = issue
  if (caseDraft?.status === 'ready') return { draft: redactedDraftOf({ ...caseDraft.draft, writtenByModel: true }, services.redactions), model: 'ready', errorCode: null }
  const material = await turnMaterialOf(services, issue)
  if (material === undefined) throw new StudioApiError('conflict', logGoneMessage(issue))
  return {
    draft: redactedDraftOf(studioFlywheelCaseDraftOf(issue, material), services.redactions),
    model: caseDraft === undefined ? 'none' : caseDraft.status,
    errorCode: caseDraft?.status === 'failed' ? caseDraft.errorCode : null,
  }
}

async function requestFlywheelCaseDrafts(services: StudioFlywheelCaseServices, call: StudioApiCall): Promise<StudioFlywheelCaseDraftsAnswer> {
  const actor = studioCallerOf(call).userId
  const { agentId, issueIds } = await studioRequestOf(call, studioFlywheelCaseDraftsRequestSchema)
  const now = Date.now()
  assertStudioFlywheelAgentScorable(await studioFlywheelAgentOf(services.agents, agentId, now), now, services.workerStaleMs)
  const batch = randomBytes(8).toString('hex')
  const queued = await services.cases.requestDrafts(agentId, issueIds, batch, now)
  await services.audit.record({ actor, action: 'flywheel.case.draft', agentId, batch, issues: issueIds.length, queued })
  return { queued }
}

/** Every text and number inside a context value, each with the path that names it. */
function contextLeavesOf(value: JsonValue, path: string): { path: string; text: string }[] {
  if (typeof value === 'string') return [{ path, text: value }]
  if (typeof value === 'number') return [{ path, text: String(value) }]
  if (Array.isArray(value)) return value.flatMap((entry, position) => contextLeavesOf(entry, `${path}[${String(position)}]`))
  if (typeof value === 'object' && value !== null) return Object.entries(value).flatMap(([key, entry]) => contextLeavesOf(entry, `${path}.${key}`))
  return []
}

/**
 * @returns why the context cannot go into a case file, or undefined when it can: it must give every key the turn's request carried a value, give no other key, and hold nothing a redaction would match, since a placeholder is no test value.
 */
function caseContextProblemOf(contextKeys: readonly string[], context: StudioFlywheelCaseWrite['context'], redactions: StudioFlywheelRedactions): string | undefined {
  const isBlank = (value: JsonValue | undefined): boolean => value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
  const missing = contextKeys.filter(key => isBlank(context[key]))
  if (missing.length > 0) return `the request context needs a test value for ${missing.join(', ')}`
  const unknown = Object.keys(context).filter(key => !contextKeys.includes(key))
  if (unknown.length > 0) return `the turn's request carried no context key ${unknown.join(', ')}; the case takes ${contextKeys.length === 0 ? 'no context' : `only ${contextKeys.join(', ')}`}`
  for (const { path, text } of contextLeavesOf(context, 'context')) {
    const formats = Object.keys(redactStudioFlywheelText(text, redactions).counts)
    if (formats.length > 0) return `${path} looks like a real ${formats.join(', ')}; give a test value, which is written to the case file as it is`
  }
  return undefined
}

/** Whether an expectation makes at least one check; a list without an entry checks nothing. */
function hasCaseExpectation(expect: StudioEvalExpect): boolean {
  const listed = (names: readonly string[] | undefined): boolean => names !== undefined && names.length > 0
  return expect.skill !== undefined
    || listed(expect.tools?.called) || listed(expect.tools?.not_called)
    || expect.cards?.areas !== undefined || expect.cards?.count !== undefined
    || expect.outcome !== undefined
    || listed(expect.text?.includes) || listed(expect.text?.excludes) || expect.text?.matches !== undefined
    || expect.model_requests?.min !== undefined || expect.model_requests?.max !== undefined
}

/** The names of the request context an issue's case needs: its model-written draft's, else the turn's own. */
async function caseContextKeysOf(services: StudioFlywheelCaseServices, issue: FlywheelIssue): Promise<string[] | undefined> {
  if (issue.caseDraft?.status === 'ready') return issue.caseDraft.draft.contextKeys
  return (await turnMaterialOf(services, issue))?.contextKeys
}

/** Write one case's file and link it; a file the eval runner does not load, or that makes another file not load, is removed again. */
async function writeFlywheelCase(services: StudioFlywheelCaseServices, agent: { id: string; dir: string }, requested: StudioFlywheelCaseWrite, actor: string): Promise<StudioFlywheelCaseWritten> {
  const refused = (error: string): StudioFlywheelCaseWritten => ({ issueId: requested.issueId, caseId: null, file: null, error })
  const issue = await services.issues.read(agent.id, requested.issueId)
  if (issue === undefined) return refused(`agent ${agent.id} has no issue ${requested.issueId}`)
  const unconvertible = unconvertibleReasonOf(issue)
  if (unconvertible !== undefined) return refused(unconvertible)
  const contextKeys = await caseContextKeysOf(services, issue)
  if (contextKeys === undefined) return refused(logGoneMessage(issue))
  const contextProblem = caseContextProblemOf(contextKeys, requested.context, services.redactions)
  if (contextProblem !== undefined) return refused(contextProblem)
  if (!hasCaseExpectation(requested.expect)) return refused('the last turn needs at least one expectation; a case that checks nothing guards nothing')
  const unloadedBefore = new Set(services.records.cases(agent.dir).filter(listing => listing.error !== undefined).map(listing => listing.file))
  const write = await writeStudioFlywheelCaseFile(agent.dir, issue, { context: requested.context, ...redactStudioFlywheelCaseTexts(requested, services.redactions) })
  if (!write.written) return refused(write.message)
  const unloaded = services.records.cases(agent.dir).find(listing => listing.error !== undefined && (basename(listing.file) === basename(write.file) || !unloadedBefore.has(listing.file)))
  if (unloaded?.error !== undefined) {
    await removeStudioFlywheelCaseFile(agent.dir, write.file)
    return refused(unloaded.error)
  }
  const linked = await services.cases.link(agent.id, issue.id, write.caseId, Date.now())
  if (linked !== 'linked') {
    await removeStudioFlywheelCaseFile(agent.dir, write.file)
    return refused(`issue ${issue.id} changed while its case was written, so the case is not kept`)
  }
  await services.audit.record({ actor, action: 'flywheel.case.write', agentId: agent.id, issueId: issue.id, caseId: write.caseId, file: write.file })
  return { issueId: issue.id, caseId: write.caseId, file: write.file, error: null }
}

async function writeFlywheelCases(services: StudioFlywheelCaseServices, call: StudioApiCall): Promise<StudioFlywheelCaseWriteAnswer> {
  const actor = studioCallerOf(call).userId
  const { agentId, cases } = await studioRequestOf(call, studioFlywheelCaseWriteRequestSchema)
  await studioFlywheelAgentOf(services.agents, agentId)
  const { dir } = await settledAgentOf(services.catalog, agentId)
  const written: StudioFlywheelCaseWritten[] = []
  // One after another: each write is checked against the files the earlier ones made.
  for (const requested of cases) written.push(await writeFlywheelCase(services, { id: agentId, dir }, requested, actor))
  return { cases: written }
}

/**
 * The routes.
 * @param services - the flywheel's store services, the agent catalog, the session logs, the eval case files, the redactions, the audit log, and how old a scoring process's heartbeat may be.
 */
export function studioFlywheelCaseRoutes(services: StudioFlywheelCaseServices): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/issues/:id/case-draft', access: 'editor', handle: call => flywheelCaseDraft(services, call) },
    { method: 'POST', path: 'flywheel/issues/case-drafts', access: 'editor', handle: call => requestFlywheelCaseDrafts(services, call) },
    { method: 'POST', path: 'flywheel/issues/cases', access: 'editor', handle: call => writeFlywheelCases(services, call) },
  ]
}
