/**
 * The endpoints of the flywheel page's turn list and of what runs scoring.
 * For any signed-in role: `flywheel/evaluations` (one page of an agent's
 * judged turns over a span of its days, narrowed by the conditions the
 * statistics' figures link with; for an editor who sends `reviewLimit`, the
 * turns a review of that day and filter would take, in its order, with
 * nothing written), `flywheel/turn` (one turn: its evaluation,
 * its question and reply from the session log, and for an editor its review
 * turn), and `flywheel/jobs` (the agent's jobs of one day, and whether there
 * are more than it lists). A viewer is answered no review and no issue, may
 * not filter by review, and is listed no deep review's and no case draft's
 * job. For an editor, each written to the audit log: `POST
 * flywheel/agents/evaluation` (scoring on or off), `POST flywheel/monitoring`
 * (automatic scoring held or resumed), `POST flywheel/budget/rate` (the rate
 * tier), and `POST flywheel/days/reassess` (every turn of a day an end user
 * asked and did not cancel is queued for scoring again; refused while no
 * scoring process would do it, and for a day that has not begun).
 * @module @lyteboat/studio-api/studio-flywheel-turn-routes
 */

import { randomBytes } from 'node:crypto'
import type { LyteboatTurnMetric } from '@lyteboat/contracts'
import { FLYWHEEL_JOB_STATUSES, FLYWHEEL_REVIEW_MAX_TURNS, flywheelTurnFilterSchema, flywheelTurnFilterShape } from '@lyteboat/contracts/flywheel'
import type { FlywheelCapability, FlywheelDayRange, FlywheelJobKind, FlywheelJobStatus, FlywheelJobTarget, FlywheelStoredEvaluation, FlywheelTurnFilter, FlywheelTurnRef, FlywheelTurnReviewLink } from '@lyteboat/contracts/flywheel'
import {
  STUDIO_FLYWHEEL_ISSUES_LIMIT, STUDIO_FLYWHEEL_JOBS_LIMIT, STUDIO_FLYWHEEL_TURNS_PAGE,
  studioFlywheelMonitoringRequestSchema, studioFlywheelRateRequestSchema, studioFlywheelReassessRequestSchema, studioFlywheelScoringSetRequestSchema,
  type StudioFlywheelAgent, type StudioFlywheelIssue, type StudioFlywheelJobList, type StudioFlywheelReassessAnswer, type StudioFlywheelTurnDetail, type StudioFlywheelTurnList, type StudioFlywheelTurnRow,
} from '@lyteboat/contracts/studio-flywheel'
import type { FlywheelAgentUpdate } from '@lyteboat/flywheel-store/agents'
import { StudioApiError, isStudioRoleAtLeast, studioSchemaProblems, type StudioApiCall, type StudioApiRoute } from './studio-api-router.ts'
import { studioCallerOf, studioRequestOf, studioWholeNumberOf } from './studio-auth-routes.ts'
import { StudioCalendar } from './studio-calendar.ts'
import { studioFlywheelAgentAnswer } from './studio-flywheel-agent-routes.ts'
import { studioFlywheelIssueOf } from './studio-flywheel-issue-answer.ts'
import { assertStudioFlywheelAgentScorable, studioFlywheelAgentIdOf, studioFlywheelAgentOf, studioFlywheelDay, studioFlywheelDayRangeOf } from './studio-flywheel-query.ts'
import { studioFlywheelTurnsOf } from './studio-flywheel-requests.ts'
import { studioFlywheelFilteredReviewTurns } from './studio-flywheel-review-targets.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelTurnServices = Pick<StudioFlywheelServices, 'store' | 'agents' | 'jobs' | 'reviews' | 'issues' | 'catalog' | 'metrics' | 'sessions' | 'audit' | 'workerStaleMs' | 'reviewMaxTurns' | 'warn'>

/** The conditions a query sends as `1`. */
const TURN_FILTER_FLAGS: ReadonlySet<string> = new Set<keyof FlywheelTurnFilter>(['clarification', 'contextLoss', 'newDemand', 'handoff'])

/** The outcomes of a turn that failed to run, as the statistics read them. */
const RUN_ERROR_OUTCOMES: ReadonlySet<string> = new Set<FlywheelStoredEvaluation['outcome']>(['errored', 'stopped_by_limit'])

/**
 * @param query - a call's query.
 * @returns the conditions it names, each under its own key.
 * @throws `invalid_request` for a flag that is not `1` and for a value its condition does not know.
 */
function studioFlywheelTurnFilterOf(query: URLSearchParams): FlywheelTurnFilter {
  const named: Record<string, string | true> = {}
  for (const key of Object.keys(flywheelTurnFilterShape)) {
    const text = query.get(key)
    if (text === null) continue
    if (!TURN_FILTER_FLAGS.has(key)) named[key] = text
    else if (text === '1') named[key] = true
    else throw new StudioApiError('invalid_request', `${key} is a flag: send it as 1, or leave it out`)
  }
  const parsed = flywheelTurnFilterSchema.safeParse(named)
  if (!parsed.success) throw new StudioApiError('invalid_request', studioSchemaProblems(parsed.error, '(the query)'))
  return parsed.data
}

/** A capability id of an evaluation as the capability it counts under, through every merge, with that capability's name. */
function countedCapabilityOf(capabilities: readonly FlywheelCapability[], capabilityId: string | undefined): { capabilityId: string | null; capabilityName: string | null } {
  if (capabilityId === undefined) return { capabilityId: null, capabilityName: null }
  const byId = new Map(capabilities.map(capability => [capability.capabilityId, capability]))
  let counted = capabilityId
  const passed = new Set<string>()
  for (let target = byId.get(counted)?.mergedInto; target !== undefined && !passed.has(target); target = byId.get(counted)?.mergedInto) {
    passed.add(counted)
    counted = target
  }
  return { capabilityId: counted, capabilityName: byId.get(counted)?.name ?? null }
}

function turnRowOf(evaluation: FlywheelStoredEvaluation, capabilities: readonly FlywheelCapability[], review: FlywheelTurnReviewLink | null): StudioFlywheelTurnRow {
  const { boundary, verification, outcome } = evaluation
  return {
    evaluationId: evaluation.evaluationId,
    sessionId: evaluation.sessionId,
    turn: evaluation.turn,
    userId: evaluation.userId ?? null,
    askedAt: evaluation.askedAt,
    question: evaluation.evidence?.questionExcerpt ?? null,
    ...countedCapabilityOf(capabilities, evaluation.capabilityId),
    score: verification === 'verification_failed' ? null : evaluation.score,
    verdict: evaluation.verdict,
    flags: {
      handoff: evaluation.handoff !== undefined,
      toolError: evaluation.attributions.includes('tool_error'),
      contextLost: evaluation.contextLost,
      clarification: evaluation.clarification !== undefined,
      newDemand: evaluation.newDemandCapabilityId !== undefined,
      rejected: outcome === 'rejected',
      falseRejection: boundary === 'false_rejection',
      boundaryViolation: boundary === 'boundary_violation',
      verificationFailed: verification === 'verification_failed',
      runError: RUN_ERROR_OUTCOMES.has(outcome),
    },
    review,
  }
}

/**
 * What a review of one day's filter would take, as the list answers it: the turns `POST flywheel/reviews` chooses for the same day, filter, and limit, in its order, on one page.
 * @throws `invalid_request` when the span is not one day or the limit is more than one review holds here.
 */
async function flywheelReviewPreview(services: StudioFlywheelTurnServices, agentId: string, days: FlywheelDayRange, filter: FlywheelTurnFilter, limit: number): Promise<StudioFlywheelTurnList> {
  if (days.fromDay !== days.toDay) throw new StudioApiError('invalid_request', 'reviewLimit: a review takes the turns of one day, so from and to must be the same day')
  if (limit < 1 || limit > services.reviewMaxTurns) throw new StudioApiError('invalid_request', `reviewLimit: one deep review holds from 1 to ${String(services.reviewMaxTurns)} turns here`)
  await studioFlywheelAgentOf(services.agents, agentId)
  const { evaluations } = await studioFlywheelFilteredReviewTurns(services, agentId, days.fromDay, filter, limit)
  const capabilities = await services.agents.capabilities(agentId)
  const rows = evaluations.map(evaluation => turnRowOf(evaluation, capabilities, evaluation.review ?? null))
  const scores = rows.flatMap(row => row.score === null ? [] : [row.score])
  return { total: rows.length, scored: scores.length, mean: scores.length === 0 ? null : scores.reduce((sum, score) => sum + score, 0) / scores.length, rows, nextOffset: null }
}

async function flywheelTurnList(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelTurnList> {
  const { store, agents } = services
  const mayReadReviews = isStudioRoleAtLeast(studioCallerOf(call).role, 'editor')
  const agentId = studioFlywheelAgentIdOf(call.query)
  const days = studioFlywheelDayRangeOf(call.query)
  const offset = studioWholeNumberOf(call.query, 'offset', 0, Number.MAX_SAFE_INTEGER)
  const filter = studioFlywheelTurnFilterOf(call.query)
  if (filter.review !== undefined && !mayReadReviews) throw new StudioApiError('forbidden', 'listing turns by their deep review needs the editor role')
  if (call.query.has('reviewLimit')) {
    if (!mayReadReviews) throw new StudioApiError('forbidden', 'listing the turns a deep review would take needs the editor role')
    return flywheelReviewPreview(services, agentId, days, filter, studioWholeNumberOf(call.query, 'reviewLimit', 1, FLYWHEEL_REVIEW_MAX_TURNS))
  }
  await studioFlywheelAgentOf(agents, agentId)
  const { evaluations, total, scored, scoreSum } = await store.listEvaluations({
    agentId, days, offset, limit: STUDIO_FLYWHEEL_TURNS_PAGE, withEvidence: true,
    ...Object.keys(filter).length === 0 ? {} : { filter },
    ...mayReadReviews ? { withReviews: true } : {},
  })
  const capabilities = await agents.capabilities(agentId)
  const listedTo = offset + evaluations.length
  return {
    total,
    scored,
    mean: scored === 0 ? null : scoreSum / scored,
    rows: evaluations.map(evaluation => turnRowOf(evaluation, capabilities, mayReadReviews ? evaluation.review ?? null : null)),
    nextOffset: evaluations.length > 0 && listedTo < total ? listedTo : null,
  }
}

/** The review turn the turn drawer shows an editor: the one named, or the turn's latest. */
async function reviewTurnOf({ issues, reviews }: StudioFlywheelTurnServices, turn: FlywheelTurnRef, issueId: string | null): Promise<StudioFlywheelIssue | null> {
  const { agentId, sessionId } = turn
  let issue
  if (issueId === null) {
    const latest = await issues.list({ agentId, sessionId, latestPerTurn: true, limit: STUDIO_FLYWHEEL_ISSUES_LIMIT })
    issue = latest.issues.find(candidate => candidate.turn === turn.turn)
    if (issue === undefined) return null
  } else {
    issue = await issues.read(agentId, issueId)
    if (issue === undefined || issue.sessionId !== sessionId || issue.turn !== turn.turn) throw new StudioApiError('not_found', `turn ${String(turn.turn)} of session ${sessionId} has no review turn ${issueId}`)
  }
  return studioFlywheelIssueOf(issue, (await reviews.read(agentId, issue.reviewId))?.review.name ?? null)
}

async function flywheelTurnDetail(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelTurnDetail> {
  const { store, agents, sessions, warn } = services
  const mayReadReviews = isStudioRoleAtLeast(studioCallerOf(call).role, 'editor')
  const agentId = studioFlywheelAgentIdOf(call.query)
  const sessionId = call.query.get('session') ?? ''
  if (sessionId === '' || call.query.get('turn') === null) throw new StudioApiError('invalid_request', 'name the turn: session and turn')
  const turn: FlywheelTurnRef = { agentId, sessionId, turn: studioWholeNumberOf(call.query, 'turn', 0, Number.MAX_SAFE_INTEGER) }
  await studioFlywheelAgentOf(agents, agentId)
  const stored = await store.readEvaluation(turn)
  const material = await sessions.turnMaterial(turn, { prior: 0, nextQuestion: false }).catch((error: unknown) => {
    warn(`lyteboat studio api: the log of session ${sessionId} of ${agentId} did not read, so its turn ${String(turn.turn)} is shown without its question and reply: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  })
  let evaluation: StudioFlywheelTurnDetail['evaluation'] = null
  if (stored !== undefined) {
    const { evidence, ...narrow } = stored
    const counted = countedCapabilityOf(await agents.capabilities(agentId), stored.capabilityId)
    evaluation = { ...narrow, ...counted.capabilityId === null ? {} : { capabilityId: counted.capabilityId }, capabilityName: counted.capabilityName, detail: evidence?.evaluation ?? null }
  }
  return {
    evaluation,
    question: material?.question ?? null,
    reply: material?.answer ?? null,
    sessionMissing: material === undefined,
    issue: mayReadReviews ? await reviewTurnOf(services, turn, call.query.get('issue')) : null,
  }
}

function jobStatusOf(query: URLSearchParams): FlywheelJobStatus | undefined {
  const text = query.get('status')
  if (text === null) return undefined
  const status = FLYWHEEL_JOB_STATUSES.find(known => known === text)
  if (status === undefined) throw new StudioApiError('invalid_request', `status must be one of ${FLYWHEEL_JOB_STATUSES.join(', ')}`)
  return status
}

/** The kinds of job a viewer is listed: what scoring does by itself. A deep review and a case draft name the turns an editor looks into. */
const JOB_KINDS_FOR_A_VIEWER: FlywheelJobKind[] = ['evaluate', 'report']

async function flywheelJobList({ agents, jobs }: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelJobList> {
  const mayReadReviews = isStudioRoleAtLeast(studioCallerOf(call).role, 'editor')
  const day = studioFlywheelDay(call.query.get('day') ?? '', 'day')
  const status = jobStatusOf(call.query)
  const agent = await studioFlywheelAgentOf(agents, studioFlywheelAgentIdOf(call.query))
  const { startedAt, endedAt } = new StudioCalendar(agent.timeZone).span(day, day)
  const listed = await jobs.list({
    agentId: agent.agentId, createdSince: startedAt, createdBefore: endedAt, limit: STUDIO_FLYWHEEL_JOBS_LIMIT, withQuestions: true,
    ...status === undefined ? {} : { statuses: [status] },
    ...mayReadReviews ? {} : { kinds: JOB_KINDS_FOR_A_VIEWER },
  })
  return {
    truncated: listed.total > listed.jobs.length,
    jobs: listed.jobs.map(({ id, target, question, attempts, durationMs, usedTokens, errorCode, status: jobStatus }) => ({
      id,
      kind: target.kind,
      status: jobStatus,
      sessionId: target.kind === 'report' ? null : target.sessionId,
      turn: target.kind === 'report' ? null : target.turn,
      question: question ?? null,
      attempts,
      durationMs: durationMs ?? null,
      usedTokens,
      errorCode: errorCode ?? null,
    })),
  }
}

/** Write one change of an agent's scoring, record it, and answer the agent as it stands. */
async function changeFlywheelScoring({ agents, catalog, audit, workerStaleMs }: StudioFlywheelTurnServices, actor: string, agentId: string, change: FlywheelAgentUpdate): Promise<StudioFlywheelAgent> {
  const agent = await agents.update(agentId, change)
  if (agent === undefined) throw new StudioApiError('not_found', `the flywheel knows no agent ${agentId}`)
  await audit.record({ actor, action: 'flywheel.scoring.set', agentId, ...change })
  return studioFlywheelAgentAnswer(agent, catalog, Date.now(), workerStaleMs)
}

async function setFlywheelScoring(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelAgent> {
  const actor = studioCallerOf(call).userId
  const { agentId, enabled } = await studioRequestOf(call, studioFlywheelScoringSetRequestSchema)
  return changeFlywheelScoring(services, actor, agentId, { enabled })
}

async function setFlywheelMonitoring(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelAgent> {
  const actor = studioCallerOf(call).userId
  const { agentId, paused } = await studioRequestOf(call, studioFlywheelMonitoringRequestSchema)
  return changeFlywheelScoring(services, actor, agentId, { paused })
}

async function setFlywheelRate(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelAgent> {
  const actor = studioCallerOf(call).userId
  const { agentId, rateTier } = await studioRequestOf(call, studioFlywheelRateRequestSchema)
  return changeFlywheelScoring(services, actor, agentId, { rateTier })
}

// The scoring process queues the same turns as they end; the rule has a second home here because the Studio mounts no scoring process.
function isRescoredTurn(metric: LyteboatTurnMetric): boolean {
  return metric.owner?.kind === 'user' && metric.outcome !== 'aborted'
}

async function reassessFlywheelDay(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelReassessAnswer> {
  const { agents, jobs, audit, workerStaleMs } = services
  const actor = studioCallerOf(call).userId
  const { agentId, day } = await studioRequestOf(call, studioFlywheelReassessRequestSchema)
  studioFlywheelDay(day, 'day')
  const now = Date.now()
  const agent = await studioFlywheelAgentOf(agents, agentId, now)
  const today = new StudioCalendar(agent.timeZone).dayAt(now)
  if (day > today) throw new StudioApiError('invalid_request', `day ${day} has not begun: the agent's today is ${today} (${agent.timeZone})`)
  assertStudioFlywheelAgentScorable(agent, now, workerStaleMs)
  const turns = await studioFlywheelTurnsOf(services, agent, { fromDay: day, toDay: day })
  if (turns === undefined) throw new StudioApiError('precondition_failed', `the turn metrics of ${agentId} for ${day} did not read, so no turn was queued`)
  const batch = randomBytes(16).toString('hex')
  const targets = turns.filter(isRescoredTurn).map((metric): FlywheelJobTarget => ({ kind: 'evaluate', agentId, sessionId: metric.sessionId, turn: metric.turn, batch }))
  const queued = await jobs.enqueue(targets, now)
  await audit.record({ actor, action: 'flywheel.day.reassess', agentId, day, batch, queued })
  return { batch, queued }
}

/**
 * The routes.
 * @param services - the flywheel's store services, the agent catalog, the turn metrics, the session logs, the audit log, and how old a scoring process's heartbeat may be.
 */
export function studioFlywheelTurnRoutes(services: StudioFlywheelTurnServices): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/evaluations', access: 'viewer', handle: call => flywheelTurnList(services, call) },
    { method: 'GET', path: 'flywheel/turn', access: 'viewer', handle: call => flywheelTurnDetail(services, call) },
    { method: 'GET', path: 'flywheel/jobs', access: 'viewer', handle: call => flywheelJobList(services, call) },
    { method: 'POST', path: 'flywheel/agents/evaluation', access: 'editor', handle: call => setFlywheelScoring(services, call) },
    { method: 'POST', path: 'flywheel/monitoring', access: 'editor', handle: call => setFlywheelMonitoring(services, call) },
    { method: 'POST', path: 'flywheel/budget/rate', access: 'editor', handle: call => setFlywheelRate(services, call) },
    { method: 'POST', path: 'flywheel/days/reassess', access: 'editor', handle: call => reassessFlywheelDay(services, call) },
  ]
}
