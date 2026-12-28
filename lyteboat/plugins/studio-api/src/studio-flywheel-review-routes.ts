/**
 * The deep review's endpoints, for an editor or an admin; a viewer sees no
 * review. `flywheel/reviews` lists an agent's reviews, `flywheel/reviews/:id`
 * answers one with its category counts and skills, `flywheel/reviews/:id/turns`
 * its turns (narrowed by verdict, or to the turns without one, by category,
 * by skill, and by what a person decided, or to the good turns nobody had to
 * decide about), and `flywheel/agents/:id/sessions/:sid/reviews` each turn of
 * one session with its latest review turn. `POST flywheel/reviews` starts a
 * review of hand-picked turns, or of the lowest-scored turns a filter
 * matches, without the turns a person already confirmed or rejected; it is
 * refused for more turns than the deployment lets one review hold, while no
 * scoring process would judge it, and when no turn is left.
 * `POST flywheel/reviews/:id/cancel` stops a running review, and `DELETE
 * flywheel/reviews/:id` removes one that ended. Every change is written to
 * the audit log.
 * @module @lyteboat/studio-api/studio-flywheel-review-routes
 */

import { z } from 'zod'
import { FLYWHEEL_CONFIRM_STATES, FLYWHEEL_FAILURE_CATEGORIES, FLYWHEEL_VERDICTS } from '@lyteboat/contracts/flywheel'
import type { FlywheelReviewKind, FlywheelReviewScope } from '@lyteboat/contracts/flywheel'
import {
  STUDIO_FLYWHEEL_ISSUES_LIMIT, studioFlywheelAgentRequestSchema, studioFlywheelReviewCreateRequestSchema,
  type StudioFlywheelReviewCreateAnswer, type StudioFlywheelReviewCreateRequest, type StudioFlywheelReviewDetail, type StudioFlywheelReviewList, type StudioFlywheelReviewTurnsAnswer,
} from '@lyteboat/contracts/studio-flywheel'
import type { FlywheelReviewTurnSeed } from '@lyteboat/flywheel-store/reviews'
import { StudioApiError, type StudioApiCall, type StudioApiRoute } from './studio-api-router.ts'
import { studioCallerOf, studioRequestOf } from './studio-auth-routes.ts'
import { studioFlywheelIssueOf } from './studio-flywheel-issue-answer.ts'
import { assertStudioFlywheelAgentScorable, studioFlywheelAgentIdOf, studioFlywheelAgentOf, studioFlywheelDay } from './studio-flywheel-query.ts'
import { studioFlywheelFilteredReviewTurns, studioFlywheelPickedTurnSeeds, studioFlywheelReviewTurnSeedsOf, undecidedStudioFlywheelTurns } from './studio-flywheel-review-targets.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelReviewServices = Pick<StudioFlywheelServices, 'store' | 'agents' | 'reviews' | 'issues' | 'audit' | 'issueWrites' | 'workerStaleMs' | 'reviewMaxTurns'>

/** What `verdict` names beside a verdict: the turns that have none, whether waiting, skipped, or failed. */
const UNJUDGED_TURNS = 'unjudged'

/** What `confirm` names beside a person's decision: the turns judged `good` that nobody decided about. */
const NO_DECISION_NEEDED = 'not_needed'

/** A query parameter that names one of a closed set; undefined when absent. */
function choiceOf<const Choices extends readonly [string, ...string[]]>(query: URLSearchParams, name: string, choices: Choices): Choices[number] | undefined {
  const text = query.get(name)
  if (text === null || text === '') return undefined
  const parsed = z.enum(choices).safeParse(text)
  if (!parsed.success) throw new StudioApiError('invalid_request', `${name} must be one of ${choices.join(', ')}`)
  return parsed.data
}

async function flywheelReviewList({ agents, reviews }: StudioFlywheelReviewServices, call: StudioApiCall): Promise<StudioFlywheelReviewList> {
  const { agentId } = await studioFlywheelAgentOf(agents, studioFlywheelAgentIdOf(call.query))
  return { reviews: await reviews.list(agentId) }
}

async function flywheelReviewDetail({ agents, reviews }: StudioFlywheelReviewServices, call: StudioApiCall): Promise<StudioFlywheelReviewDetail> {
  const { agentId } = await studioFlywheelAgentOf(agents, studioFlywheelAgentIdOf(call.query))
  const reviewId = call.params['id'] ?? ''
  const reading = await reviews.read(agentId, reviewId)
  if (reading === undefined) throw new StudioApiError('not_found', `agent ${agentId} has no deep review ${reviewId}`)
  return reading
}

/**
 * The turns a request's review takes, without those a person already decided about, with how many it asked for and what the review records of how they were chosen.
 * @throws `invalid_request` when it asks for more turns than one review holds here.
 */
async function requestedReviewTurns(services: StudioFlywheelReviewServices, request: StudioFlywheelReviewCreateRequest): Promise<{ kind: FlywheelReviewKind; requestedTurns: number; seeds: FlywheelReviewTurnSeed[]; scope: Pick<FlywheelReviewScope, 'turnLimit' | 'day' | 'filter'> }> {
  const { agentId } = request
  const { reviewMaxTurns } = services
  if (request.filter === undefined) {
    const picked = request.turns ?? []
    if (picked.length > reviewMaxTurns) throw new StudioApiError('invalid_request', `turns: one deep review holds at most ${String(reviewMaxTurns)} turns here, and ${String(picked.length)} were picked`)
    const requested = await studioFlywheelPickedTurnSeeds(services, agentId, picked)
    return { kind: 'selected', requestedTurns: requested.length, seeds: await undecidedStudioFlywheelTurns(services, agentId, requested), scope: { turnLimit: requested.length } }
  }
  const { day, limit, ...filter } = request.filter
  studioFlywheelDay(day, 'filter.day')
  if (limit > reviewMaxTurns) throw new StudioApiError('invalid_request', `filter.limit: one deep review holds at most ${String(reviewMaxTurns)} turns here`)
  const { matched, evaluations } = await studioFlywheelFilteredReviewTurns(services, agentId, day, filter, limit)
  return { kind: 'filtered', requestedTurns: matched, seeds: await studioFlywheelReviewTurnSeedsOf(services, agentId, evaluations), scope: { turnLimit: limit, day, filter } }
}

async function createFlywheelReview(services: StudioFlywheelReviewServices, call: StudioApiCall): Promise<StudioFlywheelReviewCreateAnswer> {
  const { agents, reviews, audit, workerStaleMs } = services
  const actor = studioCallerOf(call).userId
  const request = await studioRequestOf(call, studioFlywheelReviewCreateRequestSchema)
  const { agentId } = request
  const now = Date.now()
  assertStudioFlywheelAgentScorable(await studioFlywheelAgentOf(agents, agentId, now), now, workerStaleMs)
  const { kind, requestedTurns, seeds, scope } = await requestedReviewTurns(services, request)
  if (seeds.length === 0) {
    throw new StudioApiError('conflict', requestedTurns === 0 ? `no judged turn of agent ${agentId} matches, so there is nothing to review` : 'a person already confirmed or rejected every one of these turns, so there is nothing left to review')
  }
  // `provider/model`: the provider has no slash, the model may.
  const [provider = '', ...model] = request.judgeModel?.split('/') ?? []
  const { review, turns } = await reviews.create({
    agentId,
    kind,
    name: request.name ?? `深度评审 · ${String(seeds.length)} 轮`,
    scope: { requestedTurns, ...scope, ...request.judgeModel === undefined ? {} : { judgeModel: { provider, model: model.join('/') } } },
    createdBy: actor,
    turns: seeds,
  }, now)
  await audit.record({ actor, action: 'flywheel.review.create', agentId, reviewId: review.id, kind, turns: turns.length })
  return { reviewId: review.id, turns: turns.length }
}

async function cancelFlywheelReview({ agents, reviews, audit }: StudioFlywheelReviewServices, call: StudioApiCall): Promise<{ cancelled: true }> {
  const actor = studioCallerOf(call).userId
  const request = await studioRequestOf(call, studioFlywheelAgentRequestSchema)
  const reviewId = call.params['id'] ?? ''
  const { agentId } = await studioFlywheelAgentOf(agents, request.agentId)
  const outcome = await reviews.cancel(agentId, reviewId, Date.now())
  if (outcome === 'not_found') throw new StudioApiError('not_found', `agent ${agentId} has no deep review ${reviewId}`)
  if (outcome === 'not_running') throw new StudioApiError('conflict', `deep review ${reviewId} has already ended`)
  await audit.record({ actor, action: 'flywheel.review.cancel', agentId, reviewId })
  return { cancelled: true }
}

async function removeFlywheelReview({ agents, reviews, audit, issueWrites }: StudioFlywheelReviewServices, call: StudioApiCall): Promise<{ removed: true }> {
  const actor = studioCallerOf(call).userId
  const reviewId = call.params['id'] ?? ''
  const { agentId } = await studioFlywheelAgentOf(agents, studioFlywheelAgentIdOf(call.query))
  const outcome = await reviews.remove(agentId, reviewId)
  if (outcome === 'not_found') throw new StudioApiError('not_found', `agent ${agentId} has no deep review ${reviewId}`)
  if (outcome === 'running') throw new StudioApiError('conflict', `deep review ${reviewId} is still running; cancel it before deleting it`)
  // Its undecided and rejected turns went with it.
  issueWrites.record()
  await audit.record({ actor, action: 'flywheel.review.delete', agentId, reviewId })
  return { removed: true }
}

async function flywheelReviewTurns({ agents, reviews }: StudioFlywheelReviewServices, call: StudioApiCall): Promise<StudioFlywheelReviewTurnsAnswer> {
  const { query } = call
  const verdict = choiceOf(query, 'verdict', [...FLYWHEEL_VERDICTS, UNJUDGED_TURNS])
  const category = choiceOf(query, 'category', FLYWHEEL_FAILURE_CATEGORIES)
  const confirmState = choiceOf(query, 'confirm', [...FLYWHEEL_CONFIRM_STATES, NO_DECISION_NEEDED])
  const skill = query.get('skill') ?? ''
  const { agentId } = await studioFlywheelAgentOf(agents, studioFlywheelAgentIdOf(query))
  const reviewId = call.params['id'] ?? ''
  const reading = await reviews.read(agentId, reviewId)
  if (reading === undefined) throw new StudioApiError('not_found', `agent ${agentId} has no deep review ${reviewId}`)
  const turns = await reviews.turns({
    agentId,
    reviewId,
    ...verdict === undefined ? {} : verdict === UNJUDGED_TURNS ? { unjudged: true } : { verdicts: [verdict] },
    ...category === undefined ? {} : { category },
    ...skill === '' ? {} : { skill },
    ...confirmState === undefined ? {} : { confirmState },
  })
  return { turns: turns.map(turn => studioFlywheelIssueOf(turn, reading.review.name)) }
}

async function flywheelSessionReviewTurns({ agents, reviews, issues }: StudioFlywheelReviewServices, call: StudioApiCall): Promise<StudioFlywheelReviewTurnsAnswer> {
  const { agentId } = await studioFlywheelAgentOf(agents, call.params['id'] ?? '')
  const latest = await issues.list({ agentId, sessionId: call.params['sid'] ?? '', latestPerTurn: true, limit: STUDIO_FLYWHEEL_ISSUES_LIMIT })
  const names = new Map((await reviews.list(agentId)).map(review => [review.id, review.name]))
  return { turns: latest.issues.map(issue => studioFlywheelIssueOf(issue, names.get(issue.reviewId) ?? null)) }
}

/**
 * The routes.
 * @param services - the flywheel's store services, the audit log, the count of issue changes, how old a scoring process's heartbeat may be, and the most turns of a review.
 */
export function studioFlywheelReviewRoutes(services: StudioFlywheelReviewServices): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/reviews', access: 'editor', handle: call => flywheelReviewList(services, call) },
    { method: 'GET', path: 'flywheel/reviews/:id', access: 'editor', handle: call => flywheelReviewDetail(services, call) },
    { method: 'POST', path: 'flywheel/reviews', access: 'editor', handle: call => createFlywheelReview(services, call) },
    { method: 'POST', path: 'flywheel/reviews/:id/cancel', access: 'editor', handle: call => cancelFlywheelReview(services, call) },
    { method: 'DELETE', path: 'flywheel/reviews/:id', access: 'editor', handle: call => removeFlywheelReview(services, call) },
    { method: 'GET', path: 'flywheel/reviews/:id/turns', access: 'editor', handle: call => flywheelReviewTurns(services, call) },
    { method: 'GET', path: 'flywheel/agents/:id/sessions/:sid/reviews', access: 'editor', handle: call => flywheelSessionReviewTurns(services, call) },
  ]
}
