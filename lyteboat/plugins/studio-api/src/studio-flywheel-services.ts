/**
 * What the flywheel's endpoints answer from: the flywheel's store services,
 * and the Studio's own sources for what the store does not hold (the agents'
 * names, the request and tool counts of the turn metrics, the audit log).
 * @module @lyteboat/studio-api/studio-flywheel-services
 */

import type { AgentCatalogService } from '@lyteboat/agent-catalog'
import type { FlywheelStore } from '@lyteboat/flywheel-store'
import type { FlywheelStoreAgents } from '@lyteboat/flywheel-store/agents'
import type { FlywheelStoreInsight } from '@lyteboat/flywheel-store/insight'
import type { FlywheelStoreJobs } from '@lyteboat/flywheel-store/jobs'
import type { FlywheelStoreReports } from '@lyteboat/flywheel-store/reports'
import type { TurnMetricsReaderService } from '@lyteboat/turn-metrics/reader'
import type { StudioAudit } from './studio-audit.ts'
import type { StudioCalendar } from './studio-calendar.ts'
import type { StudioFlywheelMergeCounts } from './studio-flywheel-merge-counts.ts'

/** The services and settings the flywheel's endpoints share. */
export interface StudioFlywheelServices {
  store: FlywheelStore
  agents: FlywheelStoreAgents
  jobs: FlywheelStoreJobs
  insight: FlywheelStoreInsight
  reports: FlywheelStoreReports
  catalog: AgentCatalogService
  metrics: TurnMetricsReaderService
  /** The Studio's calendar, for the endpoints that take the Studio's days; an agent's days are cut in the time zone its flywheel state records. */
  calendar: StudioCalendar
  audit: StudioAudit
  /** The demand merges made so far, which the endpoints that reuse answers key them by. */
  merges: StudioFlywheelMergeCounts
  /** A scoring process serves an agent while its last heartbeat is younger than this. */
  workerStaleMs: number
  /** Where a degraded answer is reported: figures the turn metrics could not supply. */
  warn: (message: string) => void
}
