/**
 * The daily report's endpoints: `flywheel/reports` (any signed-in role) reads
 * one agent's report of one day, with where each of its quotes leads, the
 * attempt after it while that one is pending or failed, and whether a scoring
 * process serves the agent, which a pending attempt waits for. A failed
 * attempt carries the code its job ended with; the failure's own text, which
 * may quote the model provider, goes to an editor or an admin only. `POST
 * flywheel/reports/generate` (editor) queues the day's next attempt for the
 * scoring process and is written to the audit log; it is refused for a day
 * that has not begun in the agent's time zone, and while no scoring process
 * serves the agent, since nothing would write the report.
 * @module @lyteboat/studio-api/studio-flywheel-report-routes
 */

import type { FlywheelDailyReport } from '@lyteboat/contracts/flywheel'
import type { StudioRole } from '@lyteboat/contracts/studio'
import { studioFlywheelReportGenerateRequestSchema, type StudioFlywheelReportAnswer, type StudioFlywheelReportAttempt, type StudioFlywheelReportGenerateAnswer } from '@lyteboat/contracts/studio-flywheel'
import { StudioApiError, isStudioRoleAtLeast, type StudioApiCall, type StudioApiRoute } from './studio-api-router.ts'
import { studioCallerOf, studioRequestOf } from './studio-auth-routes.ts'
import { StudioCalendar } from './studio-calendar.ts'
import { isStudioFlywheelAgentServed, studioFlywheelAgentIdOf, studioFlywheelAgentOf, studioFlywheelDay } from './studio-flywheel-query.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelReportServices = Pick<StudioFlywheelServices, 'agents' | 'reports' | 'audit' | 'workerStaleMs'>

/** The attempt after the newest report as a caller of this role may read it; null when there is none. */
function attemptOf(attempt: FlywheelDailyReport | undefined, role: StudioRole): StudioFlywheelReportAttempt | null {
  if (attempt === undefined || attempt.status === 'completed') return null
  const { revision, status, error, errorCode } = attempt
  if (status === 'pending') return { revision, status }
  return {
    revision,
    status,
    ...errorCode === undefined ? {} : { errorCode },
    ...error === undefined || !isStudioRoleAtLeast(role, 'editor') ? {} : { error },
  }
}

async function flywheelReport(services: StudioFlywheelReportServices, role: StudioRole, agentId: string, day: string): Promise<StudioFlywheelReportAnswer> {
  const { agents, reports, workerStaleMs } = services
  const now = Date.now()
  const agent = await studioFlywheelAgentOf(agents, agentId, now)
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
    attempt: attemptOf(attempt, role),
    latestRevision,
    served: isStudioFlywheelAgentServed(agent, now, workerStaleMs),
  }
}

async function generateFlywheelReport({ agents, reports, audit, workerStaleMs }: StudioFlywheelReportServices, call: StudioApiCall): Promise<StudioFlywheelReportGenerateAnswer> {
  const actor = studioCallerOf(call).userId
  const { agentId, day, expectedRevision } = await studioRequestOf(call, studioFlywheelReportGenerateRequestSchema)
  studioFlywheelDay(day, 'day')
  const now = Date.now()
  const agent = await studioFlywheelAgentOf(agents, agentId, now)
  const today = new StudioCalendar(agent.timeZone).dayAt(now)
  if (day > today) throw new StudioApiError('invalid_request', `day ${day} has not begun: the agent's today is ${today} (${agent.timeZone})`)
  if (!isStudioFlywheelAgentServed(agent, now, workerStaleMs)) {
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
      handle: call => flywheelReport(services, studioCallerOf(call).role, studioFlywheelAgentIdOf(call.query), studioFlywheelDay(call.query.get('day') ?? '', 'day')),
    },
    { method: 'POST', path: 'flywheel/reports/generate', access: 'editor', handle: call => generateFlywheelReport(services, call) },
  ]
}
