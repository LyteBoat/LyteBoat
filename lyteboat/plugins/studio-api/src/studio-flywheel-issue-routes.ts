/**
 * The issue ledger's endpoints, for an editor or an admin; a viewer sees no
 * issue. `flywheel/issues` lists an agent's issues with their count by
 * status. `POST flywheel/issues/:id/confirm` writes what a person decided
 * about a judged review turn, with a corrected category and a root cause; a
 * rejection or an undo of an issue that already has its case or its fix is a
 * conflict.
 * `POST flywheel/issues/fix` marks issues fixed by a version, and `POST
 * flywheel/issues/verify` marks fixed issues verified or reopened, or starts
 * a recheck: a review of the agent's judged turns asked since the earliest
 * fix, which needs a scoring process. An action on several issues is refused
 * whole when one of them is in a status that does not allow it. Every change
 * is written to the audit log.
 * @module @lyteboat/studio-api/studio-flywheel-issue-routes
 */

import { FLYWHEEL_ISSUE_ACTION_STATUSES, FLYWHEEL_ISSUE_STATUSES } from '@lyteboat/contracts/flywheel'
import type { FlywheelIssue, FlywheelIssueStatus } from '@lyteboat/contracts/flywheel'
import {
  STUDIO_FLYWHEEL_ISSUES_LIMIT, studioFlywheelIssueConfirmRequestSchema, studioFlywheelIssueFixRequestSchema, studioFlywheelIssueVerifyRequestSchema,
  type StudioFlywheelIssue, type StudioFlywheelIssueActionAnswer, type StudioFlywheelIssueList,
} from '@lyteboat/contracts/studio-flywheel'
import { StudioApiError, type StudioApiCall, type StudioApiRoute } from './studio-api-router.ts'
import { studioCallerOf, studioRequestOf } from './studio-auth-routes.ts'
import { studioFlywheelIssueOf } from './studio-flywheel-issue-answer.ts'
import { assertStudioFlywheelAgentScorable, studioFlywheelAgentIdOf, studioFlywheelAgentOf } from './studio-flywheel-query.ts'
import { studioFlywheelRecheckTurnSeeds } from './studio-flywheel-review-targets.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelIssueServices = Pick<StudioFlywheelServices, 'store' | 'agents' | 'reviews' | 'issues' | 'audit' | 'issueWrites' | 'workerStaleMs' | 'reviewMaxTurns'>

/** How many fix versions a recheck's name lists; its scope keeps them all. */
const RECHECK_NAME_VERSIONS = 2

function issueStatusOf(query: URLSearchParams): FlywheelIssueStatus | undefined {
  const status = query.get('status')
  if (status === null || status === '') return undefined
  const known = FLYWHEEL_ISSUE_STATUSES.find(candidate => candidate === status)
  if (known === undefined) throw new StudioApiError('invalid_request', `status must be one of ${FLYWHEEL_ISSUE_STATUSES.join(', ')}`)
  return known
}

/** The refusal of a whole batch; `moved` says what the issues were to be. */
function statusRefusal(moved: string): StudioApiError {
  return new StudioApiError('conflict', `one of the issues is not this agent's, or its status does not allow it to be ${moved}; nothing was changed`)
}

async function flywheelIssueList({ agents, reviews, issues }: StudioFlywheelIssueServices, call: StudioApiCall): Promise<StudioFlywheelIssueList> {
  const status = issueStatusOf(call.query)
  const { agentId } = await studioFlywheelAgentOf(agents, studioFlywheelAgentIdOf(call.query))
  const ledger = await issues.list({ agentId, ...status === undefined ? {} : { statuses: [status] }, limit: STUDIO_FLYWHEEL_ISSUES_LIMIT })
  const names = new Map((await reviews.list(agentId)).map(review => [review.id, review.name]))
  return { counts: ledger.counts, issues: ledger.issues.map(issue => studioFlywheelIssueOf(issue, names.get(issue.reviewId) ?? null)) }
}

async function confirmFlywheelIssue({ agents, reviews, issues, audit, issueWrites }: StudioFlywheelIssueServices, call: StudioApiCall): Promise<StudioFlywheelIssue> {
  const actor = studioCallerOf(call).userId
  const { agentId: requestedAgent, state, category, rootCause } = await studioRequestOf(call, studioFlywheelIssueConfirmRequestSchema)
  const issueId = call.params['id'] ?? ''
  const { agentId } = await studioFlywheelAgentOf(agents, requestedAgent)
  const issue = await issues.confirm({ agentId, issueId, state, ...category === undefined ? {} : { category }, ...rootCause === undefined ? {} : { rootCause }, actor }, Date.now())
  if (issue === 'not_found') throw new StudioApiError('not_found', `agent ${agentId} has no review turn ${issueId}`)
  if (issue === 'not_judged') throw new StudioApiError('conflict', `review turn ${issueId} has no judgment to decide about`)
  if (issue === 'status_not_allowed') {
    const status = (await issues.read(agentId, issueId))?.status
    throw new StudioApiError('conflict', `issue ${issueId} is ${status ?? 'past its confirmation'}: an issue that has its eval case or its fix is not ${state === 'rejected' ? 'rejected' : 'set back to undecided'}; nothing was changed`)
  }
  issueWrites.record()
  await audit.record({ actor, action: 'flywheel.issue.confirm', agentId, issueId, state })
  return studioFlywheelIssueOf(issue, (await reviews.read(agentId, issue.reviewId))?.review.name ?? null)
}

async function fixFlywheelIssues({ agents, issues, audit, issueWrites }: StudioFlywheelIssueServices, call: StudioApiCall): Promise<StudioFlywheelIssueActionAnswer> {
  const actor = studioCallerOf(call).userId
  const request = await studioRequestOf(call, studioFlywheelIssueFixRequestSchema)
  const { issueIds, fixVersion } = request
  const { agentId } = await studioFlywheelAgentOf(agents, request.agentId)
  const updated = await issues.markFixed(agentId, issueIds, fixVersion, Date.now())
  if (updated === 'status_not_allowed') throw statusRefusal('marked fixed')
  issueWrites.record()
  await audit.record({ actor, action: 'flywheel.issue.fix', agentId, fixVersion, issues: updated, issueIds: issueIds.join(',') })
  return { updated, reviewId: null }
}

/** Start a review of the turns asked since the earliest fix of the issues; no issue changes. */
async function recheckFlywheelIssues(services: StudioFlywheelIssueServices, recheck: { actor: string; agentId: string; issueIds: readonly string[]; now: number }): Promise<string> {
  const { reviews, issues, reviewMaxTurns } = services
  const { actor, agentId, now } = recheck
  const allowed: readonly FlywheelIssueStatus[] = FLYWHEEL_ISSUE_ACTION_STATUSES.recheck
  const fixed: FlywheelIssue[] = []
  for (const issueId of new Set(recheck.issueIds)) {
    const issue = await issues.read(agentId, issueId)
    if (issue === undefined || !allowed.includes(issue.status)) throw statusRefusal('rechecked')
    fixed.push(issue)
  }
  const seeds = await studioFlywheelRecheckTurnSeeds(services, agentId, Math.min(...fixed.map(issue => issue.fixedAt ?? issue.askedAt)), reviewMaxTurns)
  if (seeds.length === 0) throw new StudioApiError('conflict', `no judged turn of agent ${agentId} was asked since the fix, so there is nothing to recheck yet`)
  const fixVersions = [...new Set(fixed.flatMap(issue => issue.fixVersion === undefined ? [] : [issue.fixVersion]))].sort()
  const { review } = await reviews.create({
    agentId,
    kind: 'recheck',
    name: `修复复检 · ${fixVersions.slice(0, RECHECK_NAME_VERSIONS).join(', ')}`,
    scope: { requestedTurns: seeds.length, turnLimit: reviewMaxTurns, fixVersions },
    createdBy: actor,
    turns: seeds,
  }, now)
  return review.id
}

async function verifyFlywheelIssues(services: StudioFlywheelIssueServices, call: StudioApiCall): Promise<StudioFlywheelIssueActionAnswer> {
  const { agents, issues, audit, issueWrites, workerStaleMs } = services
  const actor = studioCallerOf(call).userId
  const request = await studioRequestOf(call, studioFlywheelIssueVerifyRequestSchema)
  const { issueIds, action } = request
  const now = Date.now()
  const agent = await studioFlywheelAgentOf(agents, request.agentId, now)
  const { agentId } = agent
  if (action === 'recheck') {
    assertStudioFlywheelAgentScorable(agent, now, workerStaleMs)
    const reviewId = await recheckFlywheelIssues(services, { actor, agentId, issueIds, now })
    await audit.record({ actor, action: 'flywheel.issue.verify', agentId, verification: action, reviewId, issues: issueIds.length, issueIds: issueIds.join(',') })
    return { updated: 0, reviewId }
  }
  const updated = await issues.verify(agentId, issueIds, action, now)
  if (updated === 'status_not_allowed') throw statusRefusal(action === 'verified' ? 'marked verified' : 'reopened')
  issueWrites.record()
  await audit.record({ actor, action: 'flywheel.issue.verify', agentId, verification: action, issues: updated, issueIds: issueIds.join(',') })
  return { updated, reviewId: null }
}

/**
 * The routes.
 * @param services - the flywheel's store services, the audit log, the count of issue changes, how old a scoring process's heartbeat may be, and the most turns of a review.
 */
export function studioFlywheelIssueRoutes(services: StudioFlywheelIssueServices): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/issues', access: 'editor', handle: call => flywheelIssueList(services, call) },
    { method: 'POST', path: 'flywheel/issues/:id/confirm', access: 'editor', handle: call => confirmFlywheelIssue(services, call) },
    { method: 'POST', path: 'flywheel/issues/fix', access: 'editor', handle: call => fixFlywheelIssues(services, call) },
    { method: 'POST', path: 'flywheel/issues/verify', access: 'editor', handle: call => verifyFlywheelIssues(services, call) },
  ]
}
