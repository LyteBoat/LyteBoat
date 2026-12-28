/**
 * The flywheel part of the Studio API's wire contract: what
 * `/api/studio/config/flywheel` and `/api/studio/flywheel/*` take and answer.
 * An answer is what the flywheel's store answers (`@lyteboat/contracts/flywheel`)
 * plus what only the Studio knows: the agents' names, and the request and tool
 * counts of the turn metrics. A `day` is `YYYY-MM-DD` in the agent's time
 * zone, a `month` is `YYYY-MM`. Types, constants, and the zod schemas of the
 * requests a host validates; no other runtime behavior.
 * @module @lyteboat/contracts/studio-flywheel
 */

import { z } from 'zod'
import type {
  FlywheelBoundary,
  FlywheelDailyReportCoverage,
  FlywheelDailyReportStatus,
  FlywheelDimension,
  FlywheelInsightAlignment,
  FlywheelInsightCalendarDay,
  FlywheelInsightDemands,
  FlywheelInsightFleetAgent,
  FlywheelInsightFunnel,
  FlywheelInsightPaths,
  FlywheelInsightPreviousPeriod,
  FlywheelInsightTrendPoint,
  FlywheelVerdict,
  FlywheelVerification,
} from './flywheel.ts'

/**
 * `GET config/flywheel`: whether this Studio shows the flywheel's pages and
 * scores. `not_mounted`: the Studio runs without the flywheel's store;
 * `missing`: no scoring process ever made the database; the other reasons are
 * the store's, and `message` says what an operator should do. The pages show
 * no flywheel entry unless `available`, and the System page shows `message`
 * for every reason but `not_mounted` and `missing`.
 */
export type StudioFlywheelGate =
  | { available: true }
  | { available: false; reason: 'not_mounted' | 'missing' | 'older' | 'newer' | 'read_only' | 'time_zone'; message: string }

/** One agent the flywheel knows, as the 业务洞察 page lists it. */
export type StudioFlywheelAgent = {
  agentId: string
  /** The agent's display name; its id when the catalog no longer serves it. */
  name: string
  /** Whether its turns are scored at all. */
  evaluationEnabled: boolean
  /** Whether a scoring process can score it; when not, `notReadyReason` says why. */
  ready: boolean
  notReadyReason?: string
  /** Whether a scoring process serves it now, by its heartbeat: without one nothing is scored and no report is written, whatever the other fields say. */
  served: boolean
  /** Scoring is held for now. */
  monitoringPaused: boolean
}

/** `GET flywheel/agents`: every agent the store knows, by id. */
export type StudioFlywheelAgentsAnswer = {
  agents: StudioFlywheelAgent[]
}

/** `GET flywheel/availability?agent=`: the agent's latest day with a judged turn (null when it has none), and today, both in its time zone. */
export type StudioFlywheelAvailability = {
  latestDay: string | null
  today: string
}

/**
 * `GET flywheel/status?agent=&day=`: the agent's scoring state, and the
 * scoring jobs made on that day by state (`completed` done, `pending` queued,
 * `running`, `failed`).
 */
export type StudioFlywheelStatus = Omit<StudioFlywheelAgent, 'agentId' | 'name'> & {
  day: string
  turnDayCounts: { completed: number; pending: number; running: number; failed: number }
}

/** The funnel with what the turn metrics add: `totalTurns` is the larger of the requests and the judged turns, `unevaluatedTurns` the part of it not judged. */
export type StudioFlywheelFunnel = FlywheelInsightFunnel & {
  totalTurns: number
  unevaluatedTurns: number
}

/** One tool's calls over a span of days, from the turn metrics. */
export type StudioFlywheelToolHeat = {
  name: string
  callCount: number
  /** `callCount` over every tool's calls. */
  share: number
  errorCount: number
  /** `errorCount` over `callCount`. */
  errorRate: number
}

/** The longest span of days the flywheel's range routes cover. */
export const STUDIO_FLYWHEEL_MAX_DAYS = 366

/**
 * `GET flywheel/alignment?agent=&from=&to=` (days, both included, at most
 * {@link STUDIO_FLYWHEEL_MAX_DAYS}): the agent's judged turns over the span.
 * `totalRequests` is null when the turn metrics could not be read; the funnel
 * and the previous period then count judged turns only.
 */
export type StudioFlywheelAlignment = Omit<FlywheelInsightAlignment, 'funnel' | 'previousPeriod'> & {
  totalRequests: number | null
  funnel: StudioFlywheelFunnel
  previousPeriod: (FlywheelInsightPreviousPeriod & { totalTurns: number }) | null
  /** The most called tools first. */
  tools: StudioFlywheelToolHeat[]
}

/** `GET flywheel/paths?agent=&from=&to=`. */
export type StudioFlywheelPaths = FlywheelInsightPaths

/** `GET flywheel/demands?agent=&from=&to=`. */
export type StudioFlywheelDemands = FlywheelInsightDemands

/** `POST flywheel/demands/merge` (editor): count a candidate capability's turns under another capability from now on. */
export type StudioFlywheelDemandMergeRequest = {
  agentId: string
  /** The candidate to merge away. */
  sourceCapabilityId: string
  /** One of the agent's merge targets. */
  targetCapabilityId: string
}

/** The schema of {@link StudioFlywheelDemandMergeRequest}. */
export const studioFlywheelDemandMergeRequestSchema: z.ZodType<StudioFlywheelDemandMergeRequest> = z.strictObject({
  agentId: z.string().min(1),
  sourceCapabilityId: z.string().min(1),
  targetCapabilityId: z.string().min(1),
})

/** What `POST flywheel/demands/merge` answers; a source that is gone or already merged is `not_found`, a target it cannot merge into `conflict`. */
export type StudioFlywheelDemandMergeAnswer = {
  merged: true
}

/** How many days a trend covers, ending at the day asked for. */
export const STUDIO_FLYWHEEL_TREND_DAYS = 14

/** `GET flywheel/trends?agent=&day=`: the {@link STUDIO_FLYWHEEL_TREND_DAYS} days ending at `day`, oldest first; `requestCount` is null when the turn metrics could not be read. */
export type StudioFlywheelTrends = {
  day: string
  points: (FlywheelInsightTrendPoint & { requestCount: number | null })[]
}

/** `GET flywheel/calendar?agent=&month=`: every day of the month that has a request, a judged turn, or a report. */
export type StudioFlywheelCalendar = {
  month: string
  days: (FlywheelInsightCalendarDay & { requestCount: number | null })[]
}

/** A completed daily report as the page shows it. */
export type StudioFlywheelReport = {
  day: string
  revision: number
  /** Null once the text's retention ran out. */
  markdown: string | null
  /** A turn the report quotes was judged again after the report was written. */
  outdated: boolean
  /** Where each quote of the text leads; empty once retention ran out. */
  references: { ref: string; sessionId: string; turn: number }[]
  coverage: FlywheelDailyReportCoverage | null
  generatedAt: number
}

/** An attempt at a daily report that has not written one. */
export type StudioFlywheelReportAttempt = {
  revision: number
  status: Exclude<FlywheelDailyReportStatus, 'completed'>
  /** Why a failed attempt failed, as the code its job ended with; absent when the job left none. The pages choose their words by it. */
  errorCode?: string
  /** The failure in the scoring process's own words, which may quote the model provider; given to an editor or an admin only. */
  error?: string
}

/**
 * `GET flywheel/reports?agent=&day=`: the day's newest completed report, and
 * the attempt made after it when that one is still pending or failed.
 * `latestRevision` is what a regeneration names as the revision it replaces,
 * 0 when the day has no attempt. `served` is whether a scoring process serves
 * the agent now: a pending attempt is written only while one does.
 */
export type StudioFlywheelReportAnswer = {
  report: StudioFlywheelReport | null
  attempt: StudioFlywheelReportAttempt | null
  latestRevision: number
  served: boolean
}

/** `POST flywheel/reports/generate` (editor): write the day's report again. */
export type StudioFlywheelReportGenerateRequest = {
  agentId: string
  day: string
  /** The `latestRevision` the page last read; another value means someone else regenerated meanwhile. */
  expectedRevision: number
}

/** The schema of {@link StudioFlywheelReportGenerateRequest}. */
export const studioFlywheelReportGenerateRequestSchema: z.ZodType<StudioFlywheelReportGenerateRequest> = z.strictObject({
  agentId: z.string().min(1),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  expectedRevision: z.number().int().min(0),
})

/**
 * What `POST flywheel/reports/generate` answers once the attempt is queued. It
 * is refused as `invalid_request` for a day after the agent's today, as
 * `conflict` when `expectedRevision` is stale or an attempt is pending, and
 * as `precondition_failed` when no scoring process serves the agent.
 */
export type StudioFlywheelReportGenerateAnswer = {
  revision: number
}

/**
 * `GET flywheel/fleet-summary?from=&to=` (days of the Studio's time zone, at
 * most {@link STUDIO_FLYWHEEL_MAX_DAYS}): the judged turns of every agent the
 * flywheel knows over the span, by id, for the overview; an agent without a
 * judged turn in the span is listed with zeros.
 */
export type StudioFlywheelFleetSummary = {
  fromDay: string
  toDay: string
  userCount: number
  agents: (FlywheelInsightFleetAgent & { /** Whether the agent's turns are scored at all. */ evaluationEnabled: boolean })[]
}

/** One turn's score, as a session's page marks the turn. */
export type StudioFlywheelTurnScore = {
  turn: number
  score: number | null
  verdict: FlywheelVerdict
  boundary: FlywheelBoundary
  verification: FlywheelVerification
  dimensionScores: { [dimension in FlywheelDimension]?: number }
  /** The judge's one or two sentences; absent once their retention ran out. */
  summary?: string
  evaluatedAt: number
}

/** How many turns one page of a session's scores holds. */
export const STUDIO_FLYWHEEL_SESSION_SCORES_PAGE = 200

/**
 * `GET flywheel/agents/:id/sessions/:sid/evaluations?offset=`: one page of
 * the session's judged turns, {@link STUDIO_FLYWHEEL_SESSION_SCORES_PAGE} a
 * page. `offset` counts back from the turn asked last, so the first page
 * holds the session's latest turns; within a page the turns are in turn
 * order. `total` is the session's judged turns over all pages.
 */
export type StudioFlywheelSessionScores = {
  evaluations: StudioFlywheelTurnScore[]
  total: number
}
