/**
 * What the flywheel's endpoints answer from: the flywheel's store services,
 * and the Studio's own sources for what the store does not hold (the agents'
 * names and directories, their skills and tools, the request and tool counts
 * of the turn metrics, the session logs, the eval case files, the audit log).
 * @module @lyteboat/studio-api/studio-flywheel-services
 */

import type { AgentCatalogService } from '@lyteboat/agent-catalog'
import type { AgentInspectorService } from '@lyteboat/agent-inspector'
import type { EvalRecordsService } from '@lyteboat/eval-runner/records'
import type { FlywheelStore } from '@lyteboat/flywheel-store'
import type { FlywheelStoreAgents } from '@lyteboat/flywheel-store/agents'
import type { FlywheelStoreCases } from '@lyteboat/flywheel-store/cases'
import type { FlywheelStoreInsight } from '@lyteboat/flywheel-store/insight'
import type { FlywheelStoreIssues } from '@lyteboat/flywheel-store/issues'
import type { FlywheelStoreJobs } from '@lyteboat/flywheel-store/jobs'
import type { FlywheelStoreReports } from '@lyteboat/flywheel-store/reports'
import type { FlywheelStoreReviews } from '@lyteboat/flywheel-store/reviews'
import type { SessionIndexService } from '@lyteboat/session-index'
import type { TurnMetricsReaderService } from '@lyteboat/turn-metrics/reader'
import type { StudioAudit } from './studio-audit.ts'
import type { StudioCalendar } from './studio-calendar.ts'
import type { StudioFlywheelIssueWrites } from './studio-flywheel-issue-writes.ts'
import type { StudioFlywheelMergeCounts } from './studio-flywheel-merge-counts.ts'
import type { StudioFlywheelRedactions } from './studio-flywheel-redaction.ts'

/** The services and settings the flywheel's endpoints share. */
export interface StudioFlywheelServices {
  store: FlywheelStore
  agents: FlywheelStoreAgents
  jobs: FlywheelStoreJobs
  insight: FlywheelStoreInsight
  reports: FlywheelStoreReports
  reviews: FlywheelStoreReviews
  issues: FlywheelStoreIssues
  cases: FlywheelStoreCases
  catalog: AgentCatalogService
  /** What an agent is made of: the skills and tools an eval case may name. */
  inspector: AgentInspectorService
  metrics: TurnMetricsReaderService
  /** The session logs: a turn's question and reply, and the material an eval case is drafted from. */
  sessions: SessionIndexService
  /** The eval case files of an agent's directory, as the eval runner reads them. */
  records: EvalRecordsService
  /** The formats taken out of every eval case text before it leaves the Studio. */
  redactions: StudioFlywheelRedactions
  /** The Studio's calendar, for the endpoints that take the Studio's days; an agent's days are cut in the time zone its flywheel state records. */
  calendar: StudioCalendar
  audit: StudioAudit
  /** The demand merges made so far, which the endpoints that reuse answers key them by. */
  merges: StudioFlywheelMergeCounts
  /** The changes this Studio made to issues so far, which the fleet summary an editor reads is keyed by. */
  issueWrites: StudioFlywheelIssueWrites
  /** A scoring process serves an agent while its last heartbeat is younger than this. */
  workerStaleMs: number
  /** The most turns one deep review holds. */
  reviewMaxTurns: number
  /** Where a degraded answer is reported: figures the turn metrics could not supply. */
  warn: (message: string) => void
}
