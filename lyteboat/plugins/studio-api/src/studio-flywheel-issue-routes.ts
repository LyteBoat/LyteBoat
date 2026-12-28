/**
 * The issue ledger's endpoints, for an editor or an admin; a viewer sees no
 * issue. `flywheel/issues` lists an agent's issues with their count by
 * status. `POST flywheel/issues/:id/confirm` writes what a person decided
 * about a judged review turn, with a corrected category and a root cause.
 * `POST flywheel/issues/fix` marks issues fixed by a version, and `POST
 * flywheel/issues/verify` marks fixed issues verified or reopened, or starts
 * a recheck: a review of the agent's judged turns asked since the earliest
 * fix, which needs a scoring process. An action on several issues is refused
 * whole when one of them is in a status that does not allow it. Every change
 * is written to the audit log.
 * @module @lyteboat/studio-api/studio-flywheel-issue-routes
 */

import {
  studioFlywheelIssueConfirmRequestSchema, studioFlywheelIssueFixRequestSchema, studioFlywheelIssueVerifyRequestSchema,
  type StudioFlywheelIssue, type StudioFlywheelIssueActionAnswer, type StudioFlywheelIssueList,
} from '@lyteboat/contracts/studio-flywheel'
import type { StudioApiCall, StudioApiRoute } from './studio-api-router.ts'
import { studioFlywheelIssueOf } from './studio-flywheel-issue-answer.ts'
import { assertStudioFlywheelAgentScorable } from './studio-flywheel-query.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelIssueServices = Pick<StudioFlywheelServices, 'store' | 'agents' | 'reviews' | 'issues' | 'audit' | 'workerStaleMs'>

function flywheelIssueList(services: StudioFlywheelIssueServices, call: StudioApiCall): Promise<StudioFlywheelIssueList> {
  void [services, call, studioFlywheelIssueOf]
  throw new Error('not implemented')
}

function confirmFlywheelIssue(services: StudioFlywheelIssueServices, call: StudioApiCall): Promise<StudioFlywheelIssue> {
  void [services, call, studioFlywheelIssueConfirmRequestSchema]
  throw new Error('not implemented')
}

function fixFlywheelIssues(services: StudioFlywheelIssueServices, call: StudioApiCall): Promise<StudioFlywheelIssueActionAnswer> {
  void [services, call, studioFlywheelIssueFixRequestSchema]
  throw new Error('not implemented')
}

function verifyFlywheelIssues(services: StudioFlywheelIssueServices, call: StudioApiCall): Promise<StudioFlywheelIssueActionAnswer> {
  void [services, call, studioFlywheelIssueVerifyRequestSchema, assertStudioFlywheelAgentScorable]
  throw new Error('not implemented')
}

/**
 * The routes.
 * @param services - the flywheel's store services, the audit log, and how old a scoring process's heartbeat may be.
 */
export function studioFlywheelIssueRoutes(services: StudioFlywheelIssueServices): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/issues', access: 'editor', handle: call => flywheelIssueList(services, call) },
    { method: 'POST', path: 'flywheel/issues/:id/confirm', access: 'editor', handle: call => confirmFlywheelIssue(services, call) },
    { method: 'POST', path: 'flywheel/issues/fix', access: 'editor', handle: call => fixFlywheelIssues(services, call) },
    { method: 'POST', path: 'flywheel/issues/verify', access: 'editor', handle: call => verifyFlywheelIssues(services, call) },
  ]
}
