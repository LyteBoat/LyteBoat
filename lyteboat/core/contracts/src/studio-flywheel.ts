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
import {
  FLYWHEEL_CONFIRM_STATES,
  FLYWHEEL_FAILURE_CATEGORIES,
  FLYWHEEL_RATE_TIERS,
  FLYWHEEL_REVIEW_MAX_TURNS,
  flywheelTurnFilterShape,
} from './flywheel.ts'
import type {
  FlywheelBoundary,
  FlywheelCaseDraft,
  FlywheelConfirmState,
  FlywheelDailyReportCoverage,
  FlywheelDailyReportStatus,
  FlywheelDimension,
  FlywheelFailureCategory,
  FlywheelInsightAlignment,
  FlywheelInsightCalendarDay,
  FlywheelInsightDemands,
  FlywheelInsightFleetAgent,
  FlywheelInsightFunnel,
  FlywheelInsightPaths,
  FlywheelInsightPreviousPeriod,
  FlywheelInsightTrendPoint,
  FlywheelIssue,
  FlywheelIssueFlow,
  FlywheelIssueStatus,
  FlywheelJobKind,
  FlywheelJobStatus,
  FlywheelRateTier,
  FlywheelReview,
  FlywheelStoredEvaluation,
  FlywheelTurnEvaluation,
  FlywheelTurnFilter,
  FlywheelTurnReviewLink,
  FlywheelVerdict,
  FlywheelVerification,
} from './flywheel.ts'
import { lyteboatJsonValueSchema } from './index.ts'
import type { JsonValue } from './index.ts'
import { studioEvalExpectSchema, type StudioErrorAnswer, type StudioEvalExpect } from './studio.ts'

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
 * turns queued for scoring on that day by the state of each turn's latest
 * scoring job (`completed` done, `pending` queued, `running`, `failed`): a
 * turn scored again counts once.
 */
export type StudioFlywheelStatus = Omit<StudioFlywheelAgent, 'agentId' | 'name'> & {
  day: string
  turnDayCounts: { completed: number; pending: number; running: number; failed: number }
  /** Tokens the agent's scoring used on its current day, live reservations included. */
  usedTokensToday: number
  rateTier: FlywheelRateTier
  /** The most turns one deep review holds in this deployment, at most {@link FLYWHEEL_REVIEW_MAX_TURNS}. */
  reviewMaxTurns: number
  /** The agent's issues nobody has confirmed or rejected, whatever the day; null for a viewer. */
  openIssues: number | null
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
  agents: (Omit<FlywheelInsightFleetAgent, 'issues'> & {
    /** Whether the agent's turns are scored at all. */
    evaluationEnabled: boolean
    /** The agent's issues, the span being the window; null for a viewer. */
    issues: FlywheelIssueFlow | null
  })[]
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

const studioFlywheelDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u)
const studioFlywheelAgentIdSchema = z.string().min(1)

/** `POST flywheel/agents/evaluation` (editor): turn an agent's scoring on or off. Turning it on scores turns from now on, never earlier ones. */
export type StudioFlywheelScoringSetRequest = {
  agentId: string
  enabled: boolean
}

/** The schema of {@link StudioFlywheelScoringSetRequest}. */
export const studioFlywheelScoringSetRequestSchema: z.ZodType<StudioFlywheelScoringSetRequest> = z.strictObject({
  agentId: studioFlywheelAgentIdSchema,
  enabled: z.boolean(),
})

/** `POST flywheel/monitoring` (editor): hold or resume an agent's automatic scoring and daily report; a deep review and an eval case draft run either way. */
export type StudioFlywheelMonitoringRequest = {
  agentId: string
  paused: boolean
}

/** The schema of {@link StudioFlywheelMonitoringRequest}. */
export const studioFlywheelMonitoringRequestSchema: z.ZodType<StudioFlywheelMonitoringRequest> = z.strictObject({
  agentId: studioFlywheelAgentIdSchema,
  paused: z.boolean(),
})

/** `POST flywheel/budget/rate` (editor): set how fast an agent's turns are scored. */
export type StudioFlywheelRateRequest = {
  agentId: string
  rateTier: FlywheelRateTier
}

/** The schema of {@link StudioFlywheelRateRequest}. */
export const studioFlywheelRateRequestSchema: z.ZodType<StudioFlywheelRateRequest> = z.strictObject({
  agentId: studioFlywheelAgentIdSchema,
  rateTier: z.enum(FLYWHEEL_RATE_TIERS),
})

/** `POST flywheel/days/reassess` (editor): score again every turn of one day that an end user asked and did not cancel. */
export type StudioFlywheelReassessRequest = {
  agentId: string
  day: string
}

/** The schema of {@link StudioFlywheelReassessRequest}. */
export const studioFlywheelReassessRequestSchema: z.ZodType<StudioFlywheelReassessRequest> = z.strictObject({
  agentId: studioFlywheelAgentIdSchema,
  day: studioFlywheelDaySchema,
})

/** What `POST flywheel/days/reassess` answers: the batch the new scoring jobs carry, and how many were queued. It is refused as `invalid_request` for a day that has not begun, and as `precondition_failed` when no scoring process serves the agent. */
export type StudioFlywheelReassessAnswer = {
  batch: string
  queued: number
}

/** Why a request for work only a scoring process does was refused: the agent's scoring is turned off, the agent has no model to be judged with, or no scoring process serves it. */
export type StudioFlywheelUnscorableReason = 'scoring_off' | 'no_judge_model' | 'not_served'

/**
 * The body of a `precondition_failed` refusal that says nothing would do the
 * work asked for, as `POST flywheel/days/reassess`, `POST flywheel/reviews`,
 * a recheck of `POST flywheel/issues/verify`, and `POST
 * flywheel/issues/case-drafts` answer it: the error every refused request
 * answers, with the reason beside it.
 */
export type StudioFlywheelUnscorableAnswer = {
  error: StudioErrorAnswer['error'] & { reason: StudioFlywheelUnscorableReason }
}

/** How many judged turns one page of `GET flywheel/evaluations` holds. */
export const STUDIO_FLYWHEEL_TURNS_PAGE = 50

/** The most issues `GET flywheel/issues` lists. */
export const STUDIO_FLYWHEEL_ISSUES_LIMIT = 300

/** The most jobs `GET flywheel/jobs` lists. */
export const STUDIO_FLYWHEEL_JOBS_LIMIT = 200

/** One judged turn as the 对话明细 list shows it. */
export type StudioFlywheelTurnRow = {
  evaluationId: string
  sessionId: string
  turn: number
  userId: string | null
  askedAt: number
  /** The head of the question; null once its retention ran out. */
  question: string | null
  capabilityId: string | null
  capabilityName: string | null
  /** The score that counts; null when none does. */
  score: number | null
  verdict: FlywheelVerdict
  flags: {
    handoff: boolean
    toolError: boolean
    contextLost: boolean
    clarification: boolean
    newDemand: boolean
    rejected: boolean
    falseRejection: boolean
    boundaryViolation: boolean
    verificationFailed: boolean
    runError: boolean
  }
  /** The turn's latest judged review turn; null when it has none, and always for a viewer. */
  review: FlywheelTurnReviewLink | null
}

/**
 * `GET flywheel/evaluations?agent=&from=&to=&offset=` with the keys of
 * {@link FlywheelTurnFilter} (a flag is `1`): one page of the judged turns
 * that match, {@link STUDIO_FLYWHEEL_TURNS_PAGE} a page, the newest question
 * first. `total`, `scored`, and `mean` are over every match, not the page.
 * A viewer who sends `review` is refused as `forbidden`. With `reviewLimit`
 * (editor; `from` and `to` one day) the answer is instead what `POST
 * flywheel/reviews` would take for the same day, filter, and limit, and
 * nothing is written: the lowest-scored matches up to the limit, without the
 * turns a person already confirmed or rejected, in the review's order, on
 * one page, `total`, `scored`, and `mean` over these turns.
 */
export type StudioFlywheelTurnList = {
  total: number
  scored: number
  mean: number | null
  rows: StudioFlywheelTurnRow[]
  /** The `offset` of the next page; null on the last. */
  nextOffset: number | null
}

/** A deep review as the pages show it. */
export type StudioFlywheelReview = FlywheelReview

/** A review turn or an issue as the pages show it. */
export type StudioFlywheelIssue = FlywheelIssue & {
  /** The name of its review; null once the review was deleted. */
  reviewName: string | null
  /** Its eval case file, relative to the agent directory (`evals/<case id>.yml`); null while it has no case. */
  caseFile: string | null
}

/**
 * `GET flywheel/turn?agent=&session=&turn=[&issue=]`: one turn for the turn
 * drawer. `issue` names the review turn to show; without it an editor gets
 * the turn's latest. A viewer's `issue` is always null.
 */
export type StudioFlywheelTurnDetail = {
  /** The turn's automatic evaluation; null when it was never scored. `detail` is its long text, null once its retention ran out. */
  evaluation: (Omit<FlywheelStoredEvaluation, 'evidence'> & { capabilityName: string | null; detail: FlywheelTurnEvaluation | null }) | null
  /** The turn's question and reply from the session log; null when the log is gone. */
  question: string | null
  reply: string | null
  sessionMissing: boolean
  issue: StudioFlywheelIssue | null
}

/**
 * `GET flywheel/jobs?agent=&day=[&status=]`: the agent's jobs queued on the
 * day, the newest first, at most {@link STUDIO_FLYWHEEL_JOBS_LIMIT}. A viewer
 * is listed `evaluate` and `report` jobs only.
 */
export type StudioFlywheelJobList = {
  /** More jobs match than are listed. */
  truncated: boolean
  jobs: {
    id: string
    kind: FlywheelJobKind
    status: FlywheelJobStatus
    /** Null for a report job. */
    sessionId: string | null
    turn: number | null
    /** The head of the job's turn's question, where the turn has an evaluation whose long text is kept. */
    question: string | null
    attempts: number
    durationMs: number | null
    usedTokens: number
    errorCode: string | null
  }[]
}

/** `GET flywheel/reviews?agent=` (editor): the agent's deep reviews, the newest first. */
export type StudioFlywheelReviewList = {
  reviews: StudioFlywheelReview[]
}

/** `GET flywheel/reviews/:id?agent=` (editor): one review, its turns by category (a person's correction counts over the review's own), and the skills its turns ran under. */
export type StudioFlywheelReviewDetail = {
  review: StudioFlywheelReview
  categories: { category: FlywheelFailureCategory; count: number }[]
  skills: string[]
}

/**
 * `GET flywheel/reviews/:id/turns?agent=[&verdict=&category=&skill=&confirm=]`
 * and `GET flywheel/agents/:id/sessions/:sid/reviews` (editor): review turns;
 * the second answers each turn's latest. `verdict` is a verdict, or
 * `unjudged` for the turns without one (waiting, skipped, failed); `confirm`
 * is a person's decision, or `not_needed` for the turns judged `good` that
 * nobody decided about.
 */
export type StudioFlywheelReviewTurnsAnswer = {
  turns: StudioFlywheelIssue[]
}

/** `provider/model`, as a person writes the model a review is judged with. */
const studioFlywheelJudgeModelSchema = z.string().regex(/^[^/\s]+\/\S+$/u, 'must be provider/model')

/**
 * `POST flywheel/reviews` (editor): start a deep review, of the turns named
 * (`turns`) or of the lowest-scored turns of one day that a filter matches
 * (`filter`); exactly one of the two. Turns whose latest review turn a
 * person already confirmed or rejected are left out.
 */
export type StudioFlywheelReviewCreateRequest = {
  agentId: string
  /** `深度评审 · N 轮` when absent. */
  name?: string
  /** `provider/model`; the agent's judging model when absent. */
  judgeModel?: string
  turns?: { sessionId: string; turn: number }[]
  filter?: FlywheelTurnFilter & { day: string; /** The most turns to review. */ limit: number }
}

/** The schema of {@link StudioFlywheelReviewCreateRequest}. */
export const studioFlywheelReviewCreateRequestSchema: z.ZodType<StudioFlywheelReviewCreateRequest> = z.strictObject({
  agentId: studioFlywheelAgentIdSchema,
  name: z.string().min(1).max(255).exactOptional(),
  judgeModel: studioFlywheelJudgeModelSchema.exactOptional(),
  turns: z.array(z.strictObject({ sessionId: z.string().min(1), turn: z.number().int().min(0) })).min(1).max(FLYWHEEL_REVIEW_MAX_TURNS).exactOptional(),
  filter: z.strictObject({ ...flywheelTurnFilterShape, day: studioFlywheelDaySchema, limit: z.number().int().min(1).max(FLYWHEEL_REVIEW_MAX_TURNS) }).exactOptional(),
}).refine(request => (request.turns === undefined) !== (request.filter === undefined), 'give exactly one of turns and filter')

/** What `POST flywheel/reviews` answers. It is refused as `invalid_request` for more turns than the deployment lets one review hold (`reviewMaxTurns` of {@link StudioFlywheelStatus}), as `conflict` when no turn is left to review, and as `precondition_failed` ({@link StudioFlywheelUnscorableAnswer}) when no scoring process would judge it. */
export type StudioFlywheelReviewCreateAnswer = {
  reviewId: string
  turns: number
}

/** The body of a write that names only its agent: `POST flywheel/reviews/:id/cancel` (editor). */
export type StudioFlywheelAgentRequest = {
  agentId: string
}

/** The schema of {@link StudioFlywheelAgentRequest}. */
export const studioFlywheelAgentRequestSchema: z.ZodType<StudioFlywheelAgentRequest> = z.strictObject({
  agentId: studioFlywheelAgentIdSchema,
})

/** `GET flywheel/issues?agent=[&status=]` (editor): the agent's issues, the newest question first, at most {@link STUDIO_FLYWHEEL_ISSUES_LIMIT}; `counts` is over all of them, whatever `status`. */
export type StudioFlywheelIssueList = {
  counts: Record<FlywheelIssueStatus, number>
  issues: StudioFlywheelIssue[]
}

/** `POST flywheel/issues/:id/confirm` (editor): confirm a review turn's verdict as a problem, reject it, or undo either (`pending`). Rejecting or undoing an issue that is `converted`, `fixed`, `verified`, or `reopened` is refused as `conflict`. */
export type StudioFlywheelIssueConfirmRequest = {
  agentId: string
  state: FlywheelConfirmState
  /** The category to show in place of the review's; null takes a correction back, absent leaves it. */
  category?: FlywheelFailureCategory | null
  /** Why it went wrong; absent leaves what is written, empty clears it. */
  rootCause?: string
}

/** The schema of {@link StudioFlywheelIssueConfirmRequest}. */
export const studioFlywheelIssueConfirmRequestSchema: z.ZodType<StudioFlywheelIssueConfirmRequest> = z.strictObject({
  agentId: studioFlywheelAgentIdSchema,
  state: z.enum(FLYWHEEL_CONFIRM_STATES),
  category: z.enum(FLYWHEEL_FAILURE_CATEGORIES).nullable().exactOptional(),
  rootCause: z.string().max(4000).exactOptional(),
})

const studioFlywheelIssueIdsSchema = (most: number): z.ZodType<string[]> => z.array(z.string().min(1)).min(1).max(most)

/** `POST flywheel/issues/fix` (editor): mark issues fixed in one version. */
export type StudioFlywheelIssueFixRequest = {
  agentId: string
  issueIds: string[]
  fixVersion: string
}

/** The schema of {@link StudioFlywheelIssueFixRequest}. */
export const studioFlywheelIssueFixRequestSchema: z.ZodType<StudioFlywheelIssueFixRequest> = z.strictObject({
  agentId: studioFlywheelAgentIdSchema,
  issueIds: studioFlywheelIssueIdsSchema(STUDIO_FLYWHEEL_ISSUES_LIMIT),
  fixVersion: z.string().min(1).max(64),
})

/** `POST flywheel/issues/verify` (editor): review the turns asked since the issues' fix (`recheck`), or mark the issues `verified` or `reopened`. */
export type StudioFlywheelIssueVerifyRequest = {
  agentId: string
  issueIds: string[]
  action: 'recheck' | 'verified' | 'reopened'
}

/** The schema of {@link StudioFlywheelIssueVerifyRequest}. */
export const studioFlywheelIssueVerifyRequestSchema: z.ZodType<StudioFlywheelIssueVerifyRequest> = z.strictObject({
  agentId: studioFlywheelAgentIdSchema,
  issueIds: studioFlywheelIssueIdsSchema(STUDIO_FLYWHEEL_ISSUES_LIMIT),
  action: z.enum(['recheck', 'verified', 'reopened']),
})

/**
 * What `POST flywheel/issues/fix` and `POST flywheel/issues/verify` answer:
 * how many issues changed status, and, for a recheck, the review it started
 * (a recheck changes no issue). Both are refused whole as `conflict` when
 * one issue's status does not allow the action.
 */
export type StudioFlywheelIssueActionAnswer = {
  updated: number
  reviewId: string | null
}

/** The most issues one request drafts or writes eval cases for. */
export const STUDIO_FLYWHEEL_CASES_LIMIT = 50

/**
 * `GET flywheel/issues/:id/case-draft?agent=` (editor): the issue's eval case
 * draft, with every format the Studio redacts replaced by its placeholder.
 * `draft` is the model's when `model` is `ready`, else the one read off the
 * log; `model` says where the model's draft stands (`none`: never asked for).
 */
export type StudioFlywheelCaseDraftAnswer = {
  draft: FlywheelCaseDraft
  model: 'none' | 'queued' | 'ready' | 'failed'
  /** The code a failed draft's job ended with. */
  errorCode: string | null
}

/** `POST flywheel/issues/case-drafts` (editor): have the scoring process's model draft the issues' eval cases. */
export type StudioFlywheelCaseDraftsRequest = {
  agentId: string
  issueIds: string[]
}

/** The schema of {@link StudioFlywheelCaseDraftsRequest}. */
export const studioFlywheelCaseDraftsRequestSchema: z.ZodType<StudioFlywheelCaseDraftsRequest> = z.strictObject({
  agentId: studioFlywheelAgentIdSchema,
  issueIds: studioFlywheelIssueIdsSchema(STUDIO_FLYWHEEL_CASES_LIMIT),
})

/** What `POST flywheel/issues/case-drafts` answers; refused as `precondition_failed` when no scoring process serves the agent. */
export type StudioFlywheelCaseDraftsAnswer = {
  queued: number
}

/** One eval case to write: the issue it comes from, a value for every context key its draft names, the questions (the target turn last), and what the target turn must show. */
export type StudioFlywheelCaseWrite = {
  issueId: string
  context: { [key: string]: JsonValue }
  turns: { message: string }[]
  expect: StudioEvalExpect
  /**
   * The places of the context (`context.<key>`, as a `logged_value` refusal
   * lists them) where the test value may equal the one the logged request
   * carried: a person looked at them and says they identify no real person.
   */
  acknowledgedContextPaths?: string[]
}

/** `POST flywheel/issues/cases` (editor): write each case as a new file under the agent's `evals/`. */
export type StudioFlywheelCaseWriteRequest = {
  agentId: string
  cases: StudioFlywheelCaseWrite[]
}

/** The schema of {@link StudioFlywheelCaseWriteRequest}. */
export const studioFlywheelCaseWriteRequestSchema: z.ZodType<StudioFlywheelCaseWriteRequest> = z.strictObject({
  agentId: studioFlywheelAgentIdSchema,
  cases: z.array(z.strictObject({
    issueId: z.string().min(1),
    context: z.record(z.string(), lyteboatJsonValueSchema),
    turns: z.array(z.strictObject({ message: z.string().refine(text => text.trim() !== '', 'must not be blank') })).min(1),
    expect: studioEvalExpectSchema,
    acknowledgedContextPaths: z.array(z.string().min(1).max(1024)).max(256).exactOptional(),
  })).min(1).max(STUDIO_FLYWHEEL_CASES_LIMIT),
})

/**
 * Why a case was not written, in the parts a page words in its own language;
 * the `error` beside it says the same in English. A `field` is a place of the
 * case: `context.<key>` with the path inside its value, or `expect.<check>`
 * with the entry's index.
 */
export type StudioFlywheelCaseRefusal =
  /** The context lacks a test value for `keys`, or holds `keys` the turn's request did not carry. */
  | { code: 'context_missing' | 'context_unknown'; keys: string[] }
  /** A redaction format matches the field, or, with `key`, the key at that place (from 1) of the object the field holds. */
  | { code: 'redactable'; field: string; key?: number; formats: string[] }
  /** The context repeats the logged request's value at `paths`; a request that names them in `acknowledgedContextPaths` is let through. */
  | { code: 'logged_value'; paths: string[] }
  /** The field names a skill or a tool the agent does not have. */
  | { code: 'unknown_name'; field: string; kind: 'skill' | 'tool' }
  /** The pattern holds a redaction's placeholder. */
  | { code: 'placeholder_pattern'; field: string; placeholder: string }

/**
 * What `POST flywheel/issues/cases` answers, one entry per case in the
 * request's order: the case's id and file, or why it was not written. An
 * `error` names files relative to the agent's directory, never a path of the
 * server. `refusal` is beside the `error` of a case a person can correct in
 * its fields.
 */
export type StudioFlywheelCaseWriteAnswer = {
  cases: { issueId: string; caseId: string | null; file: string | null; error: string | null; refusal?: StudioFlywheelCaseRefusal }[]
}
