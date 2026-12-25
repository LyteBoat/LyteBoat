/**
 * The daily report's endpoints: `flywheel/reports` (any signed-in role) reads
 * one agent's report of one day, with where each of its quotes leads, and the
 * attempt after it while that one is pending or failed. `POST
 * flywheel/reports/generate` (editor) queues the day's next attempt for the
 * scoring process and is written to the audit log; it is refused while no
 * scoring process serves the agent, since nothing would write the report.
 * @module @lyteboat/studio-api/studio-flywheel-report-routes
 */

import { studioFlywheelReportGenerateRequestSchema, type StudioFlywheelReportAnswer, type StudioFlywheelReportGenerateAnswer } from '@lyteboat/contracts/studio-flywheel'
import { StudioApiError, type StudioApiCall, type StudioApiRoute } from './studio-api-router.ts'
import { studioCallerOf, studioRequestOf } from './studio-auth-routes.ts'
import { studioFlywheelAgentIdOf, studioFlywheelAgentOf, studioFlywheelDay } from './studio-flywheel-query.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelReportServices = Pick<StudioFlywheelServices, 'agents' | 'reports' | 'audit' | 'workerStaleMs'>

async function flywheelReport({ agents, reports }: StudioFlywheelReportServices, agentId: string, day: string): Promise<StudioFlywheelReportAnswer> {
  await studioFlywheelAgentOf(agents, agentId)
  const { report, outdated, attempt, latestRevision } = await reports.read(agentId, day)
  return {
    report: report === undefined
      ? null
      : {
          day: report.day,
          revision: report.revision,
          markdown: report.markdown ?? null,
          outdated,
          references: report.references.map(({ ref, sessionId, turn }) => ({ ref, sessionId, turn })),
          coverage: report.coverage ?? null,
          generatedAt: report.generatedAt ?? report.createdAt,
        },
    attempt: attempt === undefined || attempt.status === 'completed'
      ? null
      : { revision: attempt.revision, status: attempt.status, ...attempt.error === undefined ? {} : { error: attempt.error } },
    latestRevision,
  }
}

async function generateFlywheelReport({ agents, reports, audit, workerStaleMs }: StudioFlywheelReportServices, call: StudioApiCall): Promise<StudioFlywheelReportGenerateAnswer> {
  const actor = studioCallerOf(call).userId
  const { agentId, day, expectedRevision } = await studioRequestOf(call, studioFlywheelReportGenerateRequestSchema)
  studioFlywheelDay(day, 'day')
  const now = Date.now()
  const agent = await studioFlywheelAgentOf(agents, agentId, now)
  if (agent.heartbeatAt === undefined || now - agent.heartbeatAt >= workerStaleMs) {
    throw new StudioApiError('precondition_failed', `no scoring process serves agent ${agentId}, so nothing would write the report; start lyteboat flywheel with this agent`)
  }
  const start = await reports.begin({ agentId, day, expectedRevision, now })
  if (!start.ok && start.reason === 'pending') throw new StudioApiError('conflict', `revision ${String(start.latestRevision)} of the report of ${agentId} for ${day} is still being written`)
  if (!start.ok) throw new StudioApiError('conflict', `the report of ${agentId} for ${day} is at revision ${String(start.latestRevision)}, not ${String(expectedRevision)}; read it again before regenerating`)
  await audit.record({ actor, action: 'flywheel.report.generate', agentId, day, revision: start.revision })
  return { revision: start.revision }
}

/**
 * The routes.
 * @param services - the flywheel's store services, the audit log, and how old a scoring process's heartbeat may be.
 */
export function studioFlywheelReportRoutes(services: StudioFlywheelReportServices): StudioApiRoute[] {
  return [
    {
      method: 'GET', path: 'flywheel/reports', access: 'viewer',
      handle: call => flywheelReport(services, studioFlywheelAgentIdOf(call.query), studioFlywheelDay(call.query.get('day') ?? '', 'day')),
    },
    { method: 'POST', path: 'flywheel/reports/generate', access: 'editor', handle: call => generateFlywheelReport(services, call) },
  ]
}
