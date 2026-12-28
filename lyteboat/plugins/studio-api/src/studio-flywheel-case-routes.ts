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
 * area; so is a skill or a tool the agent does not have. A context value
 * equal to the one the logged request carried at the same place is refused,
 * listing the places, until the request names them as acknowledged; the
 * write's audit line then holds the places, never a value. A refusal a person
 * can correct in the case's fields carries its parts beside its sentence. A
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
  type StudioFlywheelCaseDraftAnswer, type StudioFlywheelCaseDraftsAnswer, type StudioFlywheelCaseRefusal, type StudioFlywheelCaseWrite, type StudioFlywheelCaseWriteAnswer,
} from '@lyteboat/contracts/studio-flywheel'
import { StudioApiError, type StudioApiCall, type StudioApiRoute } from './studio-api-router.ts'
import { studioCallerOf, studioRequestOf } from './studio-auth-routes.ts'
import { redactStudioFlywheelCaseTexts, studioFlywheelCaseDraftOf } from './studio-flywheel-case-draft.ts'
import { removeStudioFlywheelCaseFile, studioFlywheelCaseFileOf, studioFlywheelCaseIdOf, writeStudioFlywheelCaseFile } from './studio-flywheel-case-file.ts'
import { assertStudioFlywheelAgentScorable, studioFlywheelAgentIdOf, studioFlywheelAgentOf } from './studio-flywheel-query.ts'
import { redactStudioFlywheelText, type StudioFlywheelRedactions } from './studio-flywheel-redaction.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'
import { settledAgentOf } from './studio-workspace-routes.ts'

type StudioFlywheelCaseServices = Pick<StudioFlywheelServices, 'agents' | 'issues' | 'cases' | 'catalog' | 'inspector' | 'sessions' | 'records' | 'redactions' | 'audit' | 'issueWrites' | 'workerStaleMs' | 'warn'>

type StudioFlywheelCaseWritten = StudioFlywheelCaseWriteAnswer['cases'][number]

/** Why a case is not written: the sentence, and its parts when a person can correct the case in its fields. */
interface StudioFlywheelCaseProblem {
  error: string
  refusal?: StudioFlywheelCaseRefusal
}

/** The names an expectation may hold: the agent's skills, and its tools that can reach the model. */
interface StudioFlywheelAgentNames {
  skill: ReadonlySet<string>
  tool: ReadonlySet<string>
}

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

/** Every key of the objects nested inside a context value; a key is text a person wrote, as a value is. It is named by its object's path and its place among the object's keys, from 1, since the key itself may be what must not be repeated. */
function contextNestedKeysOf(value: JsonValue, path: string): (StudioFlywheelCaseLeaf & { position: number })[] {
  if (Array.isArray(value)) return value.flatMap((entry, position) => contextNestedKeysOf(entry, `${path}[${String(position)}]`))
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, entry], position) => [
    { path, text: key, position: position + 1 },
    ...contextNestedKeysOf(entry, `${path}.${key}`),
  ])
}

function listedNamesOf(names: readonly string[] | undefined, path: string): StudioFlywheelCaseLeaf[] {
  return (names ?? []).map((text, position) => ({ path: `${path}[${String(position)}]`, text }))
}

/** The skill and the tools an expectation names, each with the kind of thing it must be a name of. */
function expectedAgentNamesOf(expect: StudioEvalExpect): (StudioFlywheelCaseLeaf & { kind: keyof StudioFlywheelAgentNames })[] {
  return [
    ...typeof expect.skill === 'string' ? [{ path: 'expect.skill', text: expect.skill, kind: 'skill' as const }] : [],
    ...[...listedNamesOf(expect.tools?.called, 'expect.tools.called'), ...listedNamesOf(expect.tools?.not_called, 'expect.tools.not_called')].map(leaf => ({ ...leaf, kind: 'tool' as const })),
  ]
}

/** The pattern and the names of an expectation: the eval runner reads them as they stand, so a placeholder cannot take the place of any part of them. */
function expectationNamesOf(expect: StudioEvalExpect): StudioFlywheelCaseLeaf[] {
  return [
    ...expectedAgentNamesOf(expect),
    ...listedNamesOf(expect.cards?.areas, 'expect.cards.areas'),
    ...expect.text?.matches === undefined ? [] : [{ path: 'expect.text.matches', text: expect.text.matches }],
  ]
}

/** @returns the first of the leaves a redaction would match, with the formats that match it. */
function redactableLeafOf<Leaf extends StudioFlywheelCaseLeaf>(leaves: readonly Leaf[], redactions: StudioFlywheelRedactions): Leaf & { formats: string[] } | undefined {
  for (const leaf of leaves) {
    const formats = Object.keys(redactStudioFlywheelText(leaf.text, redactions).counts)
    if (formats.length > 0) return { ...leaf, formats }
  }
  return undefined
}

/**
 * @param contextKeys - the keys the turn's request carried.
 * @param context - the test values a person gave.
 * @param redactions - the compiled formats.
 * @returns why the context cannot go into a case file, or undefined when it can: it must give every key the turn's request carried a value, give no other key, and hold nothing a redaction would match (a placeholder is no test value).
 */
function caseContextProblemOf(contextKeys: readonly string[], context: StudioFlywheelCaseWrite['context'], redactions: StudioFlywheelRedactions): StudioFlywheelCaseProblem | undefined {
  const isBlank = (value: JsonValue | undefined): boolean => value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
  const missing = contextKeys.filter(key => isBlank(context[key]))
  if (missing.length > 0) return { error: `the request context needs a test value for ${missing.join(', ')}`, refusal: { code: 'context_missing', keys: missing } }
  const unknown = Object.keys(context).filter(key => !contextKeys.includes(key))
  if (unknown.length > 0) {
    return {
      error: `the turn's request carried no context key ${unknown.join(', ')}; the case takes ${contextKeys.length === 0 ? 'no context' : `only ${contextKeys.join(', ')}`}`,
      refusal: { code: 'context_unknown', keys: unknown },
    }
  }
  const redactable = redactableLeafOf(contextValuesOf(context, 'context'), redactions)
  if (redactable !== undefined) {
    return {
      error: `${redactable.path} looks like a real ${redactable.formats.join(', ')}; give a test value, which is written to the case file as it is`,
      refusal: { code: 'redactable', field: redactable.path, formats: redactable.formats },
    }
  }
  const redactableKey = redactableLeafOf(Object.entries(context).flatMap(([key, value]) => contextNestedKeysOf(value, `context.${key}`)), redactions)
  if (redactableKey !== undefined) {
    return {
      error: `key ${String(redactableKey.position)} of ${redactableKey.path} looks like a real ${redactableKey.formats.join(', ')}; a key is written to the case file as it is, so name it otherwise`,
      refusal: { code: 'redactable', field: redactableKey.path, key: redactableKey.position, formats: redactableKey.formats },
    }
  }
  return undefined
}

/** A context text as it is compared with the logged one: without the space around it, and in one compatibility form, so a fullwidth or padded copy is still the same value. */
function comparableContextText(text: string): string {
  return text.normalize('NFKC').trim()
}

/**
 * @param context - the test values a person gave.
 * @param logged - the context the turn's request carried in the session log, when the log still holds it; it is compared here and goes nowhere else.
 * @returns the places where a test value is the text or number the logged request carried at the same place.
 */
function repeatedContextPathsOf(context: StudioFlywheelCaseWrite['context'], logged: { [key: string]: JsonValue } | undefined): string[] {
  const loggedValues = new Map(contextValuesOf(logged ?? {}, 'context').map(({ path, text }) => [path, comparableContextText(text)]))
  return contextValuesOf(context, 'context').filter(({ path, text }) => comparableContextText(text) !== '' && loggedValues.get(path) === comparableContextText(text)).map(leaf => leaf.path)
}

/**
 * @param expect - what the target turn must show.
 * @param redactions - the compiled formats.
 * @param names - the agent's skill and tool names; read only when the expectation names one, and undefined when the agent is not mounted.
 * @returns why the expectation cannot go into a case file as it stands, or undefined when it can.
 */
async function caseExpectationProblemOf(expect: StudioEvalExpect, redactions: StudioFlywheelRedactions, names: () => Promise<StudioFlywheelAgentNames | undefined>): Promise<StudioFlywheelCaseProblem | undefined> {
  const redactable = redactableLeafOf(expectationNamesOf(expect), redactions)
  if (redactable !== undefined) {
    return {
      error: `${redactable.path} looks like a real ${redactable.formats.join(', ')}; a pattern and a name are written to the case file as they are, so write it without that value`,
      refusal: { code: 'redactable', field: redactable.path, formats: redactable.formats },
    }
  }
  const placeholder = redactions.find(redaction => expect.text?.matches?.includes(redaction.placeholder) === true)?.placeholder
  if (placeholder !== undefined) {
    return {
      error: `expect.text.matches holds the placeholder ${placeholder}, which stands for a redacted value and is no pattern; write the pattern without it`,
      refusal: { code: 'placeholder_pattern', field: 'expect.text.matches', placeholder },
    }
  }
  const named = expectedAgentNamesOf(expect)
  if (named.length === 0) return undefined
  const known = await names()
  if (known === undefined) return { error: 'the agent is not mounted, so the skill and the tools the case names cannot be checked; get the agent to load first' }
  const stranger = named.find(({ kind, text }) => !known[kind].has(text))
  if (stranger === undefined) return undefined
  return {
    error: `${stranger.path} names no ${stranger.kind} the agent has${stranger.kind === 'tool' ? ' and its model can reach' : ''}; a name is written to the case file as it is, so check its spelling`,
    refusal: { code: 'unknown_name', field: stranger.path, kind: stranger.kind },
  }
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

/** @returns the agent's skill names and the names of its tools that can reach the model; undefined when the agent is not mounted. */
async function agentNamesOf({ inspector }: StudioFlywheelCaseServices, agentId: string): Promise<StudioFlywheelAgentNames | undefined> {
  const [skills, tools] = await Promise.all([inspector.skills(agentId), inspector.tools(agentId)])
  if (skills === undefined || tools === undefined) return undefined
  // A tool the policy hides never reaches the model, so no turn can be expected to call it.
  return { skill: new Set(skills.skills.map(skill => skill.name)), tool: new Set(tools.filter(tool => tool.reach !== 'hidden').map(tool => tool.name)) }
}

/** The agent a request's cases are written for: its directory, and its names, read once however many cases ask. */
interface StudioFlywheelCaseAgent {
  id: string
  dir: string
  names(): Promise<StudioFlywheelAgentNames | undefined>
}

/** Write one case's file and link it; a file the eval runner does not load, or that makes another file not load, is removed again, and so is one whose link fails. */
async function writeFlywheelCase(services: StudioFlywheelCaseServices, agent: StudioFlywheelCaseAgent, requested: StudioFlywheelCaseWrite, actor: string): Promise<StudioFlywheelCaseWritten> {
  const refused = (error: string, refusal?: StudioFlywheelCaseRefusal): StudioFlywheelCaseWritten => ({ issueId: requested.issueId, caseId: null, file: null, error, ...refusal === undefined ? {} : { refusal } })
  const issue = await services.issues.read(agent.id, requested.issueId)
  if (issue === undefined) return refused(`agent ${agent.id} has no issue ${requested.issueId}`)
  const unconvertible = unconvertibleReasonOf(issue)
  if (unconvertible !== undefined) return refused(unconvertible)
  const material = await turnMaterialOf(services, issue)
  // The names of the request context the case needs: its model-written draft's, else the turn's own.
  const contextKeys = issue.caseDraft?.status === 'ready' ? issue.caseDraft.draft.contextKeys : material?.contextKeys
  if (contextKeys === undefined) return refused(logGoneMessage(issue))
  const contextProblem = caseContextProblemOf(contextKeys, requested.context, services.redactions)
  if (contextProblem !== undefined) return refused(contextProblem.error, contextProblem.refusal)
  const repeated = repeatedContextPathsOf(requested.context, await loggedContextOf(services, issue, material))
  if (repeated.some(path => requested.acknowledgedContextPaths?.includes(path) !== true)) {
    return refused(
      `${repeated.join(', ')} ${repeated.length === 1 ? 'is the value' : 'are the values'} the logged request carried; give ${repeated.length === 1 ? 'a test value' : 'test values'} of your own, or name ${repeated.length === 1 ? 'the place' : 'these places'} in acknowledgedContextPaths once you know ${repeated.length === 1 ? 'it identifies' : 'they identify'} no real person`,
      { code: 'logged_value', paths: repeated },
    )
  }
  if (!hasCaseExpectation(requested.expect)) return refused('the last turn needs at least one expectation; a case that checks nothing guards nothing')
  const expectationProblem = await caseExpectationProblemOf(requested.expect, services.redactions, agent.names)
  if (expectationProblem !== undefined) return refused(expectationProblem.error, expectationProblem.refusal)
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
  // The places a person acknowledged, by name only: what they hold is in no audit line.
  await services.audit.record({ actor, action: 'flywheel.case.write', agentId: agent.id, issueId: issue.id, caseId: write.caseId, file: write.file, ...repeated.length === 0 ? {} : { acknowledgedContextPaths: repeated } })
  return { issueId: issue.id, caseId: write.caseId, file: write.file, error: null }
}

async function writeFlywheelCases(services: StudioFlywheelCaseServices, call: StudioApiCall): Promise<StudioFlywheelCaseWriteAnswer> {
  const actor = studioCallerOf(call).userId
  const { agentId, cases } = await studioRequestOf(call, studioFlywheelCaseWriteRequestSchema)
  await studioFlywheelAgentOf(services.agents, agentId)
  const { dir } = await settledAgentOf(services.catalog, agentId)
  let names: Promise<StudioFlywheelAgentNames | undefined> | undefined
  const agent: StudioFlywheelCaseAgent = { id: agentId, dir, names: () => names ??= agentNamesOf(services, agentId) }
  const written: StudioFlywheelCaseWritten[] = []
  // One after another: each write is checked against the files the earlier ones made.
  for (const requested of cases) {
    try {
      written.push(await writeFlywheelCase(services, agent, requested, actor))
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
 * @param services - the flywheel's store services, the agent catalog and inspector, the session logs, the eval case files, the redactions, the audit log, the count of issue changes, how old a scoring process's heartbeat may be, and where a failed write is reported.
 */
export function studioFlywheelCaseRoutes(services: StudioFlywheelCaseServices): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/issues/:id/case-draft', access: 'editor', handle: call => flywheelCaseDraft(services, call) },
    { method: 'POST', path: 'flywheel/issues/case-drafts', access: 'editor', handle: call => requestFlywheelCaseDrafts(services, call) },
    { method: 'POST', path: 'flywheel/issues/cases', access: 'editor', handle: call => writeFlywheelCases(services, call) },
  ]
}
