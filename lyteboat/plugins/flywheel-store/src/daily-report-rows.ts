/**
 * A daily report's row: how one attempt reads back, and the schemas of the
 * JSON it keeps (the turns its text quotes, and how much of the day it
 * covers). An attempt whose job was given up before it ended has a row that
 * still says `pending`; it reads as failed.
 * @module @lyteboat/flywheel-store/daily-report-rows
 */

import { z } from 'zod'
import { FLYWHEEL_DAILY_REPORT_REF_PATTERN, FLYWHEEL_DAILY_REPORT_STATUSES } from '@lyteboat/contracts/flywheel'
import type { FlywheelDailyReport, FlywheelDailyReportCoverage, FlywheelDailyReportReference } from '@lyteboat/contracts/flywheel'
import type { FlywheelDailyReportsTable } from './flywheel-tables.ts'

const statusSchema = z.enum(FLYWHEEL_DAILY_REPORT_STATUSES)

const referencesSchema: z.ZodType<FlywheelDailyReportReference[]> = z.array(z.object({
  agentId: z.string(),
  sessionId: z.string(),
  turn: z.number().int(),
  ref: z.string().regex(FLYWHEEL_DAILY_REPORT_REF_PATTERN),
  evaluationId: z.string(),
  evaluationRevision: z.number().int(),
}))

const coverageSchema: z.ZodType<FlywheelDailyReportCoverage> = z.object({
  requestCount: z.number().int().nullable(),
  evaluatedTurns: z.number().int(),
  scoredTurns: z.number().int(),
  unfinishedTurns: z.number().int(),
})

/** What a pending attempt reads as once its job is no longer queued or running. */
export interface FlywheelDailyReportGivenUp {
  /** When the job ended, when its row is still there. */
  endedAt?: number
  /** The job's error code, when it has one. */
  errorCode?: string
}

/**
 * @param row - one attempt's row.
 * @param givenUp - for a `pending` row: how its job ended without it; absent while the job is queued or running, and for a row that ended.
 * @returns the attempt.
 * @throws when a column holds what this build's schemas do not know.
 */
export function flywheelDailyReportOf(row: FlywheelDailyReportsTable, givenUp?: FlywheelDailyReportGivenUp): FlywheelDailyReport {
  const status = statusSchema.parse(row.status)
  const attempt = { agentId: row.agent_id, day: row.day, revision: row.revision, createdAt: row.created_at }
  if (status === 'pending' && givenUp !== undefined) {
    const error = `the report's job was given up before it wrote the report${givenUp.errorCode === undefined ? '' : ` (${givenUp.errorCode})`}`
    return { ...attempt, status: 'failed', error, ...(givenUp.errorCode === undefined ? {} : { errorCode: givenUp.errorCode }), references: [], ...(givenUp.endedAt === undefined ? {} : { generatedAt: givenUp.endedAt }) }
  }
  return {
    ...attempt,
    status,
    ...(row.error === null ? {} : { error: row.error }),
    ...(row.error_code === null ? {} : { errorCode: row.error_code }),
    ...(row.markdown === null ? {} : { markdown: row.markdown }),
    references: row.quotes === null ? [] : referencesSchema.parse(JSON.parse(row.quotes)),
    ...(row.coverage === null ? {} : { coverage: coverageSchema.parse(JSON.parse(row.coverage)) }),
    ...(row.prompt_version === null ? {} : { stamp: { ...(row.model === null ? {} : { model: row.model }), promptVersion: row.prompt_version } }),
    ...(row.generated_at === null ? {} : { generatedAt: row.generated_at }),
  }
}
