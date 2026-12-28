/**
 * The endpoints of the flywheel page's turn list and of what runs scoring.
 * For any signed-in role: `flywheel/evaluations` (one page of an agent's
 * judged turns over a span of its days, narrowed by the conditions the
 * statistics' figures link with), `flywheel/turn` (one turn: its evaluation,
 * its question and reply from the session log, and for an editor its review
 * turn), and `flywheel/jobs` (the agent's jobs of one day). A viewer is
 * answered no review and no issue, and may not filter by review. For an
 * editor, each written to the audit log: `POST flywheel/agents/evaluation`
 * (scoring on or off), `POST flywheel/monitoring` (automatic scoring held or
 * resumed), `POST flywheel/budget/rate` (the rate tier), and `POST
 * flywheel/days/reassess` (every turn of a day an end user asked and did not
 * cancel is queued for scoring again; refused while no scoring process would
 * do it, and for a day that has not begun).
 * @module @lyteboat/studio-api/studio-flywheel-turn-routes
 */

import {
  studioFlywheelMonitoringRequestSchema, studioFlywheelRateRequestSchema, studioFlywheelReassessRequestSchema, studioFlywheelScoringSetRequestSchema,
  type StudioFlywheelAgent, type StudioFlywheelJobList, type StudioFlywheelReassessAnswer, type StudioFlywheelTurnDetail, type StudioFlywheelTurnList,
} from '@lyteboat/contracts/studio-flywheel'
import type { StudioApiCall, StudioApiRoute } from './studio-api-router.ts'
import { studioFlywheelIssueOf } from './studio-flywheel-issue-answer.ts'
import { assertStudioFlywheelAgentScorable } from './studio-flywheel-query.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelTurnServices = Pick<StudioFlywheelServices, 'store' | 'agents' | 'jobs' | 'reviews' | 'issues' | 'catalog' | 'metrics' | 'sessions' | 'audit' | 'workerStaleMs' | 'warn'>

function flywheelTurnList(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelTurnList> {
  void [services, call]
  throw new Error('not implemented')
}

function flywheelTurnDetail(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelTurnDetail> {
  void [services, call, studioFlywheelIssueOf]
  throw new Error('not implemented')
}

function flywheelJobList(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelJobList> {
  void [services, call]
  throw new Error('not implemented')
}

function setFlywheelScoring(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelAgent> {
  void [services, call, studioFlywheelScoringSetRequestSchema]
  throw new Error('not implemented')
}

function setFlywheelMonitoring(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelAgent> {
  void [services, call, studioFlywheelMonitoringRequestSchema]
  throw new Error('not implemented')
}

function setFlywheelRate(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelAgent> {
  void [services, call, studioFlywheelRateRequestSchema]
  throw new Error('not implemented')
}

function reassessFlywheelDay(services: StudioFlywheelTurnServices, call: StudioApiCall): Promise<StudioFlywheelReassessAnswer> {
  void [services, call, studioFlywheelReassessRequestSchema, assertStudioFlywheelAgentScorable]
  throw new Error('not implemented')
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
