/**
 * The deep review's endpoints, for an editor or an admin; a viewer sees no
 * review. `flywheel/reviews` lists an agent's reviews, `flywheel/reviews/:id`
 * answers one with its category counts and skills, `flywheel/reviews/:id/turns`
 * its turns, and `flywheel/agents/:id/sessions/:sid/reviews` each turn of one
 * session with its latest review turn. `POST flywheel/reviews` starts a
 * review of hand-picked turns, or of the lowest-scored turns a filter
 * matches, without the turns a person already confirmed or rejected; it is
 * refused while no scoring process would judge it, and when no turn is left.
 * `POST flywheel/reviews/:id/cancel` stops a running review, and `DELETE
 * flywheel/reviews/:id` removes one that ended. Every change is written to
 * the audit log.
 * @module @lyteboat/studio-api/studio-flywheel-review-routes
 */

import {
  studioFlywheelAgentRequestSchema, studioFlywheelReviewCreateRequestSchema,
  type StudioFlywheelReviewCreateAnswer, type StudioFlywheelReviewDetail, type StudioFlywheelReviewList, type StudioFlywheelReviewTurnsAnswer,
} from '@lyteboat/contracts/studio-flywheel'
import type { StudioApiCall, StudioApiRoute } from './studio-api-router.ts'
import { studioFlywheelIssueOf } from './studio-flywheel-issue-answer.ts'
import { assertStudioFlywheelAgentScorable } from './studio-flywheel-query.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelReviewServices = Pick<StudioFlywheelServices, 'store' | 'agents' | 'reviews' | 'issues' | 'audit' | 'workerStaleMs'>

function flywheelReviewList(services: StudioFlywheelReviewServices, call: StudioApiCall): Promise<StudioFlywheelReviewList> {
  void [services, call]
  throw new Error('not implemented')
}

function flywheelReviewDetail(services: StudioFlywheelReviewServices, call: StudioApiCall): Promise<StudioFlywheelReviewDetail> {
  void [services, call]
  throw new Error('not implemented')
}

function createFlywheelReview(services: StudioFlywheelReviewServices, call: StudioApiCall): Promise<StudioFlywheelReviewCreateAnswer> {
  void [services, call, studioFlywheelReviewCreateRequestSchema, assertStudioFlywheelAgentScorable]
  throw new Error('not implemented')
}

function cancelFlywheelReview(services: StudioFlywheelReviewServices, call: StudioApiCall): Promise<{ cancelled: true }> {
  void [services, call, studioFlywheelAgentRequestSchema]
  throw new Error('not implemented')
}

function removeFlywheelReview(services: StudioFlywheelReviewServices, call: StudioApiCall): Promise<{ removed: true }> {
  void [services, call]
  throw new Error('not implemented')
}

function flywheelReviewTurns(services: StudioFlywheelReviewServices, call: StudioApiCall): Promise<StudioFlywheelReviewTurnsAnswer> {
  void [services, call, studioFlywheelIssueOf]
  throw new Error('not implemented')
}

function flywheelSessionReviewTurns(services: StudioFlywheelReviewServices, call: StudioApiCall): Promise<StudioFlywheelReviewTurnsAnswer> {
  void [services, call]
  throw new Error('not implemented')
}

/**
 * The routes.
 * @param services - the flywheel's store services, the audit log, and how old a scoring process's heartbeat may be.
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
