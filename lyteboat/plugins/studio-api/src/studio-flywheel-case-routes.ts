/**
 * The endpoints that turn an issue into an eval case, for an editor or an
 * admin. `flywheel/issues/:id/case-draft` answers the draft of an issue's
 * case, redacted: read off the session log, or the model's once that is
 * ready; it holds the names of the request context the case needs and never
 * a value. `POST flywheel/issues/case-drafts` queues the model's draft of
 * several issues for the scoring process. `POST flywheel/issues/cases` writes
 * each case into the agent's `evals/` directory, one file per case, after
 * redacting its messages and the texts its answer is checked against. What
 * is written as it stands is refused when a redaction would match it: a
 * context value or key, a pattern, and the name of a skill, a tool, or a card
 * area; so is a context value equal to the one the logged request carried. A
 * file the eval runner does not accept is removed again, and a case that
 * fails while it is written is reported as that case's error, the others'
 * files standing. An issue gets one case: an existing file is never
 * replaced. No refusal names a path outside the agent's directory. Every
 * change is written to the audit log.
 * @module @lyteboat/studio-api/studio-flywheel-case-routes
 */

import { randomBytes } from 'node:crypto'
import { basename, sep } from 'node:path'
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
import { removeStudioFlywheelCaseFile, studioFlywheelCaseFileOf, studioFlywheelCaseIdOf, writeStudioFlywheelCaseFile } from './studio-flywheel-case-file.ts'
import { assertStudioFlywheelAgentScorable, studioFlywheelAgentIdOf, studioFlywheelAgentOf } from './studio-flywheel-query.ts'
import { redactStudioFlywheelText, type StudioFlywheelRedactions } from './studio-flywheel-redaction.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'
import { settledAgentOf } from './studio-workspace-routes.ts'

type StudioFlywheelCaseServices = Pick<StudioFlywheelServices, 'agents' | 'issues' | 'cases' | 'catalog' | 'sessions' | 'records' | 'redactions' | 'audit' | 'issueWrites' | 'workerStaleMs' | 'warn'>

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

/** A piece of a case that is written to its file as it stands, with the path that names it. */
interface StudioFlywheelCaseLeaf {
  path: string
  text: string
}

/** Every text and number inside a context value, each with the path that names it. */
function contextValuesOf(value: JsonValue, path: string): StudioFlywheelCaseLeaf[] {
  if (typeof value === 'string') return [{ path, text: value }]
  if (typeof value === 'number') return [{ path, text: String(value) }]
  if (Array.isArray(value)) return value.flatMap((entry, position) => contextValuesOf(entry, `${path}[${String(position)}]`))
  if (typeof value === 'object' && value !== null) return Object.entries(value).flatMap(([key, entry]) => contextValuesOf(entry, `${path}.${key}`))
  return []
}

/** Every key of the objects nested inside a context value; a key is text a person wrote, as a value is. The path names its place among its object's keys, since the key itself may be what must not be repeated. */
function contextNestedKeysOf(value: JsonValue, path: string): StudioFlywheelCaseLeaf[] {
  if (Array.isArray(value)) return value.flatMap((entry, position) => contextNestedKeysOf(entry, `${path}[${String(position)}]`))
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, entry], position) => [
    { path: `key ${String(position + 1)} of ${path}`, text: key },
    ...contextNestedKeysOf(entry, `${path}.${key}`),
  ])
}

/** The pattern and the names of an expectation: the eval runner reads them as they stand, so a placeholder cannot take the place of any part of them. */
function expectationNamesOf(expect: StudioEvalExpect): StudioFlywheelCaseLeaf[] {
  const listed = (names: readonly string[] | undefined, path: string): StudioFlywheelCaseLeaf[] => (names ?? []).map((text, position) => ({ path: `${path}[${String(position)}]`, text }))
  return [
    ...typeof expect.skill === 'string' ? [{ path: 'expect.skill', text: expect.skill }] : [],
    ...listed(expect.tools?.called, 'expect.tools.called'),
    ...listed(expect.tools?.not_called, 'expect.tools.not_called'),
    ...listed(expect.cards?.areas, 'expect.cards.areas'),
    ...expect.text?.matches === undefined ? [] : [{ path: 'expect.text.matches', text: expect.text.matches }],
  ]
}

/** @returns the first of the leaves a redaction would match, with the formats that match it. */
function redactableLeafOf(leaves: readonly StudioFlywheelCaseLeaf[], redactions: StudioFlywheelRedactions): { path: string; formats: string[] } | undefined {
  for (const { path, text } of leaves) {
    const formats = Object.keys(redactStudioFlywheelText(text, redactions).counts)
    if (formats.length > 0) return { path, formats }
  }
  return undefined
}

/**
 * @param contextKeys - the keys the turn's request carried.
 * @param context - the test values a person gave.
 * @param redactions - the compiled formats.
 * @param logged - the context the turn's request carried in the session log, when the log still holds it; it is compared here and goes nowhere else.
 * @returns why the context cannot go into a case file, or undefined when it can: it must give every key the turn's request carried a value, give no other key, hold nothing a redaction would match (a placeholder is no test value), and repeat no text or number of the logged request at the same place.
 */
function caseContextProblemOf(contextKeys: readonly string[], context: StudioFlywheelCaseWrite['context'], redactions: StudioFlywheelRedactions, logged: { [key: string]: JsonValue } | undefined): string | undefined {
  const isBlank = (value: JsonValue | undefined): boolean => value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
  const missing = contextKeys.filter(key => isBlank(context[key]))
  if (missing.length > 0) return `the request context needs a test value for ${missing.join(', ')}`
  const unknown = Object.keys(context).filter(key => !contextKeys.includes(key))
  if (unknown.length > 0) return `the turn's request carried no context key ${unknown.join(', ')}; the case takes ${contextKeys.length === 0 ? 'no context' : `only ${contextKeys.join(', ')}`}`
  const values = contextValuesOf(context, 'context')
  const redactable = redactableLeafOf(values, redactions)
  if (redactable !== undefined) return `${redactable.path} looks like a real ${redactable.formats.join(', ')}; give a test value, which is written to the case file as it is`
  const redactableKey = redactableLeafOf(Object.entries(context).flatMap(([key, value]) => contextNestedKeysOf(value, `context.${key}`)), redactions)
  if (redactableKey !== undefined) return `${redactableKey.path} looks like a real ${redactableKey.formats.join(', ')}; a key is written to the case file as it is, so name it otherwise`
  const loggedValues = new Map(contextValuesOf(logged ?? {}, 'context').map(({ path, text }) => [path, text]))
  const repeated = values.find(({ path, text }) => text.trim() !== '' && loggedValues.get(path) === text)
  if (repeated !== undefined) return `${repeated.path} is the value the logged request carried; give a test value of your own`
  return undefined
}

/** @returns why the expectation cannot go into a case file as it stands, or undefined when it can. */
function caseExpectationProblemOf(expect: StudioEvalExpect, redactions: StudioFlywheelRedactions): string | undefined {
  const redactable = redactableLeafOf(expectationNamesOf(expect), redactions)
  if (redactable !== undefined) return `${redactable.path} looks like a real ${redactable.formats.join(', ')}; a pattern and a name are written to the case file as they are, so write it without that value`
  const placeholder = redactions.find(redaction => expect.text?.matches?.includes(redaction.placeholder) === true)?.placeholder
  if (placeholder !== undefined) return `expect.text.matches holds the placeholder ${placeholder}, which stands for a redacted value and is no pattern; write the pattern without it`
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

/** The request context the turn's human message carried in the session log. Its values are compared with a case's test values and are never answered, logged, or audited. */
async function loggedContextOf(services: StudioFlywheelCaseServices, issue: FlywheelIssue, material: FlywheelTurnMaterial | undefined): Promise<{ [key: string]: JsonValue } | undefined> {
  const question = material?.items.find(item => item.kind === 'user')
  if (question === undefined) return undefined
  const session = await services.sessions.detail(issue.agentId, issue.sessionId)
  const message = session?.items.find(item => item.kind === 'user' && item.seq === question.seq)
  return message?.kind === 'user' ? message.request?.context : undefined
}

/** A message of the eval runner without the agent's directory in front of its files, so it names them as `evals/<file>`. */
function withoutAgentDir(message: string, agentDir: string): string {
  return message.split(`${agentDir}${sep}`).join('')
}

/** Write one case's file and link it; a file the eval runner does not load, or that makes another file not load, is removed again, and so is one whose link fails. */
async function writeFlywheelCase(services: StudioFlywheelCaseServices, agent: { id: string; dir: string }, requested: StudioFlywheelCaseWrite, actor: string): Promise<StudioFlywheelCaseWritten> {
  const refused = (error: string): StudioFlywheelCaseWritten => ({ issueId: requested.issueId, caseId: null, file: null, error })
  const issue = await services.issues.read(agent.id, requested.issueId)
  if (issue === undefined) return refused(`agent ${agent.id} has no issue ${requested.issueId}`)
  const unconvertible = unconvertibleReasonOf(issue)
  if (unconvertible !== undefined) return refused(unconvertible)
  const material = await turnMaterialOf(services, issue)
  // The names of the request context the case needs: its model-written draft's, else the turn's own.
  const contextKeys = issue.caseDraft?.status === 'ready' ? issue.caseDraft.draft.contextKeys : material?.contextKeys
  if (contextKeys === undefined) return refused(logGoneMessage(issue))
  const contextProblem = caseContextProblemOf(contextKeys, requested.context, services.redactions, await loggedContextOf(services, issue, material))
  if (contextProblem !== undefined) return refused(contextProblem)
  if (!hasCaseExpectation(requested.expect)) return refused('the last turn needs at least one expectation; a case that checks nothing guards nothing')
  const expectationProblem = caseExpectationProblemOf(requested.expect, services.redactions)
  if (expectationProblem !== undefined) return refused(expectationProblem)
  const unloadedBefore = new Set(services.records.cases(agent.dir).filter(listing => listing.error !== undefined).map(listing => listing.file))
  const write = await writeStudioFlywheelCaseFile(agent.dir, issue, { context: requested.context, ...redactStudioFlywheelCaseTexts(requested, services.redactions) })
  if (!write.written) {
    if (write.reason !== 'conflict') return refused(write.message)
    const current = await services.issues.read(agent.id, issue.id)
    const linkedSince = current === undefined ? undefined : unconvertibleReasonOf(current)
    return refused(linkedSince ?? `${write.message}. Issue ${issue.id} is not linked to it, so a write that did not finish left it there: unless someone is writing this case right now, delete ${studioFlywheelCaseFileOf(studioFlywheelCaseIdOf(issue))} from the agent's directory and try again`)
  }
  try {
    const unloaded = services.records.cases(agent.dir).find(listing => listing.error !== undefined && (basename(listing.file) === basename(write.file) || !unloadedBefore.has(listing.file)))
    if (unloaded?.error !== undefined) {
      await removeStudioFlywheelCaseFile(agent.dir, write.file)
      return refused(withoutAgentDir(unloaded.error, agent.dir))
    }
    const linked = await services.cases.link(agent.id, issue.id, write.caseId, Date.now())
    if (linked !== 'linked') {
      await removeStudioFlywheelCaseFile(agent.dir, write.file)
      return refused(`issue ${issue.id} changed while its case was written, so the case is not kept`)
    }
  } catch (error: unknown) {
    await removeStudioFlywheelCaseFile(agent.dir, write.file)
    throw error
  }
  services.issueWrites.record()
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
  for (const requested of cases) {
    try {
      written.push(await writeFlywheelCase(services, { id: agentId, dir }, requested, actor))
    } catch (error: unknown) {
      // The cases written before it stand, so the answer still says which they are; the cause goes to the log, where a path does no harm.
      services.warn(`lyteboat studio api: writing the eval case of issue ${requested.issueId} of ${agentId} failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
      written.push({ issueId: requested.issueId, caseId: null, file: null, error: 'the Studio failed while writing this case, so it is not kept; the Studio\'s log says why' })
    }
  }
  return { cases: written }
}

/**
 * The routes.
 * @param services - the flywheel's store services, the agent catalog, the session logs, the eval case files, the redactions, the audit log, the count of issue changes, how old a scoring process's heartbeat may be, and where a failed write is reported.
 */
export function studioFlywheelCaseRoutes(services: StudioFlywheelCaseServices): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/issues/:id/case-draft', access: 'editor', handle: call => flywheelCaseDraft(services, call) },
    { method: 'POST', path: 'flywheel/issues/case-drafts', access: 'editor', handle: call => requestFlywheelCaseDrafts(services, call) },
    { method: 'POST', path: 'flywheel/issues/cases', access: 'editor', handle: call => writeFlywheelCases(services, call) },
  ]
}
