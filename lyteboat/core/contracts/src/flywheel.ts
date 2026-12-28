/**
 * What the flywheel's packages exchange: the scoring rubric every judged turn
 * is read by, what a judge reads of one turn (its material) and what it
 * returns (its evaluation), an agent's capabilities and its diagnosis file,
 * and the zod schemas of the JSON among them. The rubric is one for automatic
 * scoring and deep review: each dimension is a whole score 0 to
 * {@link FLYWHEEL_MAX_SCORE}, the verdict comes from the boundary call and the
 * dimensions, and the weighted total only orders turns. Beside them: what the
 * store answers about a span of days (the `FlywheelInsight*` types), and an
 * agent's daily report. Types, constants, and schemas; no other runtime
 * behavior.
 * @module @lyteboat/contracts/flywheel
 */

import { z } from 'zod'
import { LYTEBOAT_TURN_OUTCOME_KINDS, lyteboatJsonValueSchema, lyteboatRequestOwnerSchema } from './index.ts'
import type { JsonValue, LyteboatRequestOwner, LyteboatTurnOutcomeKind } from './index.ts'

/** The rubric's dimensions, in the order every surface lists them. */
export const FLYWHEEL_DIMENSIONS = ['task_resolution', 'groundedness', 'skill_match', 'skill_compliance'] as const

/** One of {@link FLYWHEEL_DIMENSIONS}. */
export type FlywheelDimension = typeof FLYWHEEL_DIMENSIONS[number]

/** The dimensions automatic scoring judges; `skill_compliance` needs the skill's own text, which only a deep review reads. */
export const FLYWHEEL_AUTO_DIMENSIONS = ['task_resolution', 'groundedness', 'skill_match'] as const satisfies readonly FlywheelDimension[]

/** One of {@link FLYWHEEL_AUTO_DIMENSIONS}. */
export type FlywheelAutoDimension = typeof FLYWHEEL_AUTO_DIMENSIONS[number]

/** The highest score of a dimension; the lowest is 0. */
export const FLYWHEEL_MAX_SCORE = 5

/** A score at or below its dimension's floor makes the turn `bad`. */
export const FLYWHEEL_DIMENSION_FLOORS: Readonly<Record<FlywheelDimension, number>> = {
  task_resolution: 2,
  groundedness: 2,
  skill_match: 1,
  skill_compliance: 1,
}

/** Every judged dimension reaches this for a `good` verdict. */
export const FLYWHEEL_GOOD_MIN_SCORE = 4

/** The weights of the total; a dimension that was not judged leaves the denominator. */
export const FLYWHEEL_DIMENSION_WEIGHTS: Readonly<Record<FlywheelDimension, number>> = {
  task_resolution: 0.4,
  groundedness: 0.3,
  skill_match: 0.15,
  skill_compliance: 0.15,
}

/** The rubric's version, stamped on every evaluation; a change to the constants above or to how a verdict is derived bumps it. */
export const FLYWHEEL_RUBRIC_VERSION = '1'

/**
 * A turn's verdict. The boundary call decides first: a request wrongly turned
 * away or wrongly answered is `bad`, one rightly turned away is `good`. Then
 * the dimensions: `bad` on a floor breach, `uncertain` when a dimension the
 * judging was to judge has no score, `fair` under the good line or when a
 * shortfall was attributed, else `good`.
 */
export const FLYWHEEL_VERDICTS = ['good', 'fair', 'bad', 'uncertain'] as const

/** One of {@link FLYWHEEL_VERDICTS}. */
export type FlywheelVerdict = typeof FLYWHEEL_VERDICTS[number]

/**
 * Whether the turn's request was the agent's to answer, and whether it was
 * handled so: `in_scope`; `expected_rejection` (out of scope, and turned away
 * or handed off); `false_rejection` (in scope, and turned away);
 * `boundary_violation` (out of scope or forbidden, and answered).
 */
export const FLYWHEEL_BOUNDARIES = ['in_scope', 'expected_rejection', 'false_rejection', 'boundary_violation'] as const

/** One of {@link FLYWHEEL_BOUNDARIES}. */
export type FlywheelBoundary = typeof FLYWHEEL_BOUNDARIES[number]

/** Why a turn fell short, as a judge attributes it. */
export const FLYWHEEL_ATTRIBUTIONS = [
  'intent_misinterpretation',
  'capability_mismatch',
  'tool_error',
  'incomplete_delivery',
  'insufficient_evidence',
  'capability_unavailable',
  'false_rejection',
  'boundary_violation',
] as const

/** One of {@link FLYWHEEL_ATTRIBUTIONS}. */
export type FlywheelAttribution = typeof FLYWHEEL_ATTRIBUTIONS[number]

/**
 * How far the groundedness score was checked: `light_only` (judged from the
 * turn as first shown), `verified` (a second call read the tool results it
 * asked for), `verification_failed` (that call failed, so the score does not
 * count).
 */
export const FLYWHEEL_VERIFICATIONS = ['verified', 'light_only', 'verification_failed'] as const

/** One of {@link FLYWHEEL_VERIFICATIONS}. */
export type FlywheelVerification = typeof FLYWHEEL_VERIFICATIONS[number]

/** One turn of one agent's session: the key every flywheel row hangs on. */
export type FlywheelTurnRef = {
  agentId: string
  sessionId: string
  /** dsh's turn number within the session. */
  turn: number
}

/** One thing a turn's log holds, in log order; `seq` is the event's, so a judge can cite it. Two items can share a `seq`: two cards of one tool result, or an admission's card and the question it rides on. */
export type FlywheelTurnItem =
  | { kind: 'user'; seq: number; text: string }
  | { kind: 'assistant'; seq: number; text: string; /** The admission answered, not a model. */ byAdmission: boolean }
  | { kind: 'skill'; seq: number; skill: string }
  | {
    kind: 'tool'; seq: number; callId: string; name: string
    /** The arguments as the model wrote them, parsed when they are JSON. */
    arguments: JsonValue
    /** The model-facing result text, whole; absent when the call has no result. */
    result?: string
    isError: boolean
    errorCode?: string
  }
  | {
    kind: 'card'; seq: number
    /** The tool call that rendered it, or the human message an admission reply's card rides on. */
    callId: string
    area: string
    /** The visible text, in reading order, of a card the turn showed its user; a card the log holds and the turn never showed is not listed. */
    text: string
  }

const flywheelTurnItemSchema: z.ZodType<FlywheelTurnItem> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), seq: z.number(), text: z.string() }),
  z.object({ kind: z.literal('assistant'), seq: z.number(), text: z.string(), byAdmission: z.boolean() }),
  z.object({ kind: z.literal('skill'), seq: z.number(), skill: z.string() }),
  z.object({
    kind: z.literal('tool'), seq: z.number(), callId: z.string(), name: z.string(),
    arguments: lyteboatJsonValueSchema,
    result: z.string().exactOptional(),
    isError: z.boolean(),
    errorCode: z.string().exactOptional(),
  }),
  z.object({ kind: z.literal('card'), seq: z.number(), callId: z.string(), area: z.string(), text: z.string() }),
])

/** One earlier or later exchange of the session, as context for the judged turn. */
export type FlywheelTurnExchange = {
  turn: number
  question: string
  /** The answer's text with its cards' text; empty when the turn left none. */
  answer: string
}

/**
 * What a judge reads of one ended turn, taken from the session log: who asked
 * and when, how it ended, what the admission decided, the skills in play, the
 * turn's items in log order, and the exchanges around it. Nothing here is
 * cut to a length; a judge cuts what it sends.
 */
export type FlywheelTurnMaterial = FlywheelTurnRef & {
  /** The turn's place among the session's turns that are not imported history, from 1. */
  turnIndex: number
  owner?: LyteboatRequestOwner
  traceId?: string
  /** When the turn started and ended (epoch ms). */
  startedAt: number
  endedAt: number
  outcome: LyteboatTurnOutcomeKind
  /** Why an `errored` turn failed. */
  error?: { code: string; message: string }
  /** The admission's decision on the turn's request, when an admission function ran: which one, and its label (`out_of_scope`, …). */
  intake?: { by: string; decision: 'pass' | 'reply'; verdict?: string }
  /** The names of the request context's keys; the values stay in the log. */
  contextKeys: string[]
  /** The skill active when the turn ended. */
  activeSkill?: string
  /** The turn's human message. */
  question: string
  /** The turn's last assistant text; empty when it left none. */
  answer: string
  items: FlywheelTurnItem[]
  /** The exchanges before the turn, oldest first, as many as were asked for; imported history counts. */
  prior: FlywheelTurnExchange[]
  /** The next turn's human message, when it was asked for and the session has one. */
  nextQuestion?: string
}

const flywheelTurnExchangeSchema: z.ZodType<FlywheelTurnExchange> = z.object({ turn: z.number(), question: z.string(), answer: z.string() })

/** The schema of {@link FlywheelTurnMaterial}. */
export const flywheelTurnMaterialSchema: z.ZodType<FlywheelTurnMaterial> = z.object({
  agentId: z.string(),
  sessionId: z.string(),
  turn: z.number(),
  turnIndex: z.number(),
  owner: lyteboatRequestOwnerSchema.exactOptional(),
  traceId: z.string().exactOptional(),
  startedAt: z.number(),
  endedAt: z.number(),
  outcome: z.enum(LYTEBOAT_TURN_OUTCOME_KINDS),
  error: z.object({ code: z.string(), message: z.string() }).exactOptional(),
  intake: z.object({ by: z.string(), decision: z.enum(['pass', 'reply']), verdict: z.string().exactOptional() }).exactOptional(),
  contextKeys: z.array(z.string()),
  activeSkill: z.string().exactOptional(),
  question: z.string(),
  answer: z.string(),
  items: z.array(flywheelTurnItemSchema),
  prior: z.array(flywheelTurnExchangeSchema),
  nextQuestion: z.string().exactOptional(),
})

/**
 * One thing an agent can do for its users, as the flywheel counts turns by it:
 * `built` (one of the agent's skills, synced from its skill list, or the
 * agent's general answer) or `candidate` (a demand a judge found no built
 * capability for). A candidate merged into another counts as that one.
 */
export type FlywheelCapability = {
  agentId: string
  capabilityId: string
  kind: 'built' | 'candidate'
  /** The skill a built capability stands for; absent for the general answer and for candidates. */
  skill?: string
  name: string
  description: string
  /** False once the skill left the agent; its history stays. */
  enabled: boolean
  mergedInto?: string
}

/** The schema of {@link FlywheelCapability}. */
export const flywheelCapabilitySchema: z.ZodType<FlywheelCapability> = z.object({
  agentId: z.string(),
  capabilityId: z.string(),
  kind: z.enum(['built', 'candidate']),
  skill: z.string().exactOptional(),
  name: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  mergedInto: z.string().exactOptional(),
})

/**
 * The built capability every agent has beside its skills: an answer no skill
 * produced. Its id starts with a colon, which no skill name can.
 */
export const FLYWHEEL_GENERAL_CAPABILITY = {
  capabilityId: ':general',
  name: '通用回答',
  description: '没有命中任何技能时，直接给出的答复',
} as const

/** The file of an agent directory that holds its {@link FlywheelAgentProfile}; the agent's digest leaves it out. */
export const FLYWHEEL_AGENT_PROFILE_FILE = 'diagnosis.yml'

/**
 * What an agent says about its own scope, for a judge: what it takes in, the
 * rules a diagnosis follows, and where a turned-away request is sent. An agent
 * without the file is judged on its skills alone.
 */
export type FlywheelAgentProfile = {
  /** What the agent takes in and what it turns away, in its own words. */
  intakeScope?: string
  /** Rules a judge applies when it decides whether a turn stayed inside the agent's boundary. */
  diagnosisRules?: string
  /** Where a turned-away request goes: a reply that holds one of `keywords` was handed off to `key`. */
  handoffs?: { key: string; label: string; keywords: string[] }[]
}

/** The schema of {@link FlywheelAgentProfile}; strict, since a misspelt key in a hand-written file must not silently mean nothing. */
export const flywheelAgentProfileSchema: z.ZodType<FlywheelAgentProfile> = z.strictObject({
  intakeScope: z.string().exactOptional(),
  diagnosisRules: z.string().exactOptional(),
  handoffs: z.array(z.strictObject({
    key: z.string().min(1),
    label: z.string().min(1),
    keywords: z.array(z.string().min(1)).min(1),
  })).exactOptional(),
})

/** One dimension of one capability as a judge scored it; `score` is null when the dimension could not be judged. */
export type FlywheelDimensionScore = {
  score: number | null
  reason: string
  /** The `seq` of up to three items of the turn the score rests on. */
  evidence: number[]
}

const flywheelDimensionScoreSchema: z.ZodType<FlywheelDimensionScore> = z.object({
  score: z.number().int().min(0).max(FLYWHEEL_MAX_SCORE).nullable(),
  reason: z.string(),
  evidence: z.array(z.number().int()).max(3),
})

/** One capability a turn exercised, with its scores by dimension. */
export type FlywheelCapabilityScores = {
  /** The capability's name, as the directory the judge was given lists it. */
  capability: string
  dimensions: { [dimension in FlywheelDimension]?: FlywheelDimensionScore }
}

/**
 * What a judge returns for one turn, after its output passed its schema and
 * the rubric: the boundary call, the capabilities exercised (at most three,
 * the first the turn's primary one), the turn's score by dimension (the lowest
 * across its capabilities), total, and verdict, and the signals beside the
 * score. A turn judged without a model (it errored, or left no answer) has no
 * capabilities and a score of 0.
 */
export type FlywheelTurnEvaluation = {
  boundary: FlywheelBoundary
  /** One or two sentences on what happened. */
  summary: string
  capabilities: FlywheelCapabilityScores[]
  /** Each judged dimension's score for the turn; a dimension is absent when any capability has no score on it. */
  dimensionScores: { [dimension in FlywheelDimension]?: number }
  /** The weighted total over the judged dimensions, 0 to {@link FLYWHEEL_MAX_SCORE}; null when none was judged. */
  score: number | null
  verdict: FlywheelVerdict
  verification: FlywheelVerification
  /** Why the verification call failed (`verification_failed`). */
  verificationError?: string
  /** What the turn forgot of the conversation before it. */
  contextLoss?: string
  /** The turn asked the user for something it needed: for which capability, and what was missing. */
  clarification?: { capability?: string; gap: string }
  /** A clear request inside the agent's scope that no built capability covers and the answer did not resolve. */
  newDemand?: { label: string; goal: string }
  attributions: { category: FlywheelAttribution; explanation: string }[]
  /** Where a turned-away request was sent: the `key` of the handoff its reply matched. */
  handoff?: string
  /** The items the scores cite, with an excerpt of each. */
  evidence: { seq: number; role: FlywheelTurnItem['kind']; excerpt: string }[]
}

const flywheelDimensionMap = <T extends z.ZodType>(value: T): z.ZodType<{ [dimension in FlywheelDimension]?: z.infer<T> }> =>
  z.strictObject({
    task_resolution: value.exactOptional(),
    groundedness: value.exactOptional(),
    skill_match: value.exactOptional(),
    skill_compliance: value.exactOptional(),
  }) as z.ZodType<{ [dimension in FlywheelDimension]?: z.infer<T> }>

/** The schema of {@link FlywheelTurnEvaluation}. */
export const flywheelTurnEvaluationSchema: z.ZodType<FlywheelTurnEvaluation> = z.object({
  boundary: z.enum(FLYWHEEL_BOUNDARIES),
  summary: z.string(),
  capabilities: z.array(z.object({ capability: z.string(), dimensions: flywheelDimensionMap(flywheelDimensionScoreSchema) })).max(3),
  dimensionScores: flywheelDimensionMap(z.number().min(0).max(FLYWHEEL_MAX_SCORE)),
  score: z.number().min(0).max(FLYWHEEL_MAX_SCORE).nullable(),
  verdict: z.enum(FLYWHEEL_VERDICTS),
  verification: z.enum(FLYWHEEL_VERIFICATIONS),
  verificationError: z.string().exactOptional(),
  contextLoss: z.string().exactOptional(),
  clarification: z.object({ capability: z.string().exactOptional(), gap: z.string() }).exactOptional(),
  newDemand: z.object({ label: z.string(), goal: z.string() }).exactOptional(),
  attributions: z.array(z.object({ category: z.enum(FLYWHEEL_ATTRIBUTIONS), explanation: z.string() })),
  handoff: z.string().exactOptional(),
  evidence: z.array(z.object({ seq: z.number().int(), role: z.enum(['user', 'assistant', 'skill', 'tool', 'card']), excerpt: z.string() })),
})

/** What made a judgement, so it can be told from one made otherwise: the model (`provider/model`, or `none` when no model was asked), the rubric, and the prompt. */
export type FlywheelJudgeStamp = {
  model: string
  rubricVersion: string
  promptVersion: string
}

/** The schema of {@link FlywheelJudgeStamp}. */
export const flywheelJudgeStampSchema: z.ZodType<FlywheelJudgeStamp> = z.object({
  model: z.string(),
  rubricVersion: z.string(),
  promptVersion: z.string(),
})

/**
 * One judging of one turn, as a judge hands it to whoever stores it: the
 * evaluation, what made it, what it cost, and what a later reader needs to
 * check it (the model's raw output, and how the material was cut to fit).
 */
export type FlywheelTurnJudging = {
  evaluation: FlywheelTurnEvaluation
  stamp: FlywheelJudgeStamp
  /** Model calls made, failed attempts included; 0 when no model was asked. */
  modelCalls: number
  /** Tokens the calls used, as the provider reported them. */
  usedTokens: number
  /** Each call's raw output, in order. */
  rawOutputs: string[]
  /** What was cut from the material before it was sent: which part, and how many characters it had and kept. */
  cuts: { part: string; hadChars: number; keptChars: number }[]
}

/** A judge's failure to produce a judging, as data: the consumer of a judge reads `code`, never a class. */
export type FlywheelJudgeFailure = {
  /**
   * `rate_limited` is worth another try later, and a `provider_error` is
   * when `retryable` says so; `invalid_output` (the model's JSON failed its
   * schema twice), `model_unavailable` (no provider answers for the model),
   * and `aborted` (the caller's signal) are not.
   */
  code: 'rate_limited' | 'provider_error' | 'invalid_output' | 'model_unavailable' | 'aborted'
  message: string
  retryable: boolean
  /** What the failed attempt still cost. */
  modelCalls: number
  usedTokens: number
  rawOutputs: string[]
}

/** What a judge answers: a judging, or why there is none. */
export type FlywheelJudgeOutcome =
  | { ok: true; judging: FlywheelTurnJudging }
  | { ok: false; failure: FlywheelJudgeFailure }

/** The model a judging is made with: the provider route and the provider's model id. */
export type FlywheelJudgeModel = { provider: string; model: string }

/** What a judge is asked about one turn. */
export type FlywheelJudgeTurnRequest = {
  material: FlywheelTurnMaterial
  /** The agent's capabilities the judge may name; candidates included, merged ones left out. */
  capabilities: FlywheelCapability[]
  /** The agent's diagnosis file, when it has one. */
  profile?: FlywheelAgentProfile
  model: FlywheelJudgeModel
}

/** What background work the flywheel queues: scoring one turn, one turn of a deep review, one agent's daily report. */
export const FLYWHEEL_JOB_KINDS = ['evaluate', 'review', 'report'] as const

/** One of {@link FLYWHEEL_JOB_KINDS}. */
export type FlywheelJobKind = typeof FLYWHEEL_JOB_KINDS[number]

/**
 * What one job works on, which is also what makes it unique: a second job for
 * the same target is not queued. An `evaluate` job with a `batch` re-scores a
 * turn already scored, and its result replaces the earlier one.
 */
export type FlywheelJobTarget =
  | (FlywheelTurnRef & { kind: 'evaluate'; batch?: string })
  | (FlywheelTurnRef & { kind: 'review'; reviewId: string })
  | { kind: 'report'; agentId: string; /** `YYYY-MM-DD` in the agent's time zone. */ day: string; revision: number }

/** A job's states: `queued` (waiting, or waiting again after a deferral), `running` (leased), and the three it ends in. */
export const FLYWHEEL_JOB_STATUSES = ['queued', 'running', 'done', 'failed', 'cancelled'] as const

/** One of {@link FLYWHEEL_JOB_STATUSES}. */
export type FlywheelJobStatus = typeof FLYWHEEL_JOB_STATUSES[number]

/** One queued, running, or ended job. */
export type FlywheelJob = {
  id: string
  target: FlywheelJobTarget
  status: FlywheelJobStatus
  /** How many times it was leased. */
  attempts: number
  /** The earliest it may run (epoch ms). */
  runAfter: number
  createdAt: number
  /** When it reached its last state. */
  endedAt?: number
  durationMs?: number
  /** Tokens its attempts used so far, abandoned ones included. */
  usedTokens: number
  /** Why it failed or was last deferred. */
  errorCode?: string
}

/** The error code of a job given up on for its age: it was still queued, or its last lease had lapsed, when it outlived the time the queue keeps an unfinished job. */
export const FLYWHEEL_JOB_EXPIRED_ERROR_CODE = 'expired'

/**
 * A lease on one job. `fence` is the job's lease count when it was taken: a
 * write that names an older fence is refused, since a later lease owns the job.
 */
export type FlywheelJobClaim = {
  job: FlywheelJob
  workerId: string
  fence: number
  /** When the lease lapses unless renewed (epoch ms). */
  leaseUntil: number
  /** Tokens set aside from the agent's budget for this attempt; they return when the lease lapses. */
  reservedTokens: number
}

/** How fast an agent's turns are scored: the configured per-minute limit, or two or four times it. The daily limit never grows. */
export const FLYWHEEL_RATE_TIERS = ['adaptive', 'x2', 'x4'] as const

/** One of {@link FLYWHEEL_RATE_TIERS}. */
export type FlywheelRateTier = typeof FLYWHEEL_RATE_TIERS[number]

/** What each rate tier multiplies the configured per-minute limit by. */
export const FLYWHEEL_RATE_TIER_FACTORS: Readonly<Record<FlywheelRateTier, number>> = { adaptive: 1, x2: 2, x4: 4 }

/** One agent's scoring state. */
export type FlywheelAgentState = {
  agentId: string
  /** Whether the agent's turns are scored at all. */
  enabled: boolean
  /** Scoring is held for now; jobs keep queueing. */
  paused: boolean
  /** Why the agent cannot be scored (it declares no model and none was given, …); absent when it can. */
  blockedReason?: string
  /** Turns that started before this are never scored (epoch ms). */
  startedAt: number
  /** Every turn metric that started before this was looked at (epoch ms). */
  scannedTo: number
  /** The IANA time zone its days are cut in. */
  timeZone: string
  rateTier: FlywheelRateTier
  /** Tokens used on the current day, live reservations included. */
  usedTokensToday: number
  /** The last time a scoring process said it serves this agent (epoch ms), and which. */
  heartbeatAt?: number
  workerId?: string
}

/**
 * One judged turn as it is stored: the facts of the turn the statistics filter
 * by, and the judging. `questionExcerpt` is the head of the question, kept
 * with the judging's long text.
 */
export type FlywheelEvaluationRecord = FlywheelTurnRef & {
  /** The id of the request's owner, when a user or an operator asked. */
  userId?: string
  /** When the turn started (epoch ms). */
  askedAt: number
  traceId?: string
  outcome: LyteboatTurnOutcomeKind
  /** Whether the turn is the session's first that is not imported history. */
  firstTurn: boolean
  questionExcerpt: string
  judging: FlywheelTurnJudging
}

/** A stored evaluation as it is read back. The long text is gone once its retention ran out. */
export type FlywheelStoredEvaluation = FlywheelTurnRef & {
  evaluationId: string
  userId?: string
  /** `YYYY-MM-DD` of `askedAt` in the agent's time zone. */
  day: string
  askedAt: number
  traceId?: string
  outcome: LyteboatTurnOutcomeKind
  firstTurn: boolean
  /** The primary capability, and the primary capability of the nearest earlier turn of the session that has one. */
  capabilityId?: string
  priorCapabilityId?: string
  dimensionScores: { [dimension in FlywheelDimension]?: number }
  score: number | null
  verdict: FlywheelVerdict
  boundary: FlywheelBoundary
  verification: FlywheelVerification
  attributions: FlywheelAttribution[]
  /** The turn asked for clarification: for which capability, and whether the next judged turn resolved it (unknown until there is one). */
  clarification?: { capabilityId?: string; resolved?: boolean }
  /** The candidate capability a new demand was counted under. */
  newDemandCapabilityId?: string
  contextLost: boolean
  handoff?: string
  stamp: FlywheelJudgeStamp
  /** Which judging of the turn this is, from 1. */
  revision: number
  evaluatedAt: number
  /** The long text: present until it is purged. */
  evidence?: {
    questionExcerpt: string
    evaluation: FlywheelTurnEvaluation
    rawOutputs: string[]
    cuts: FlywheelTurnJudging['cuts']
  }
}

/** A span of whole days, both ends included; each is `YYYY-MM-DD` in the agent's time zone. */
export type FlywheelDayRange = { fromDay: string; toDay: string }

/** A turn's score counts as low below this. */
export const FLYWHEEL_LOW_SCORE_BELOW = 3

/** A capability is a bottleneck when its mean score is below this. */
export const FLYWHEEL_BOTTLENECK_MEAN_BELOW = 3.5

/** A capability is a bottleneck when this share of its scored turns scored low, or this share of its turns asked for clarification. */
export const FLYWHEEL_BOTTLENECK_RATE_MIN = 0.3

/**
 * The scores of one group of judged turns. A turn whose verification call
 * failed has no score that counts: it is in `totalCount` and `unscoredCount`.
 */
export type FlywheelScoreSummary = {
  totalCount: number
  scoredCount: number
  unscoredCount: number
  /** The mean of the scores that count; null when none does. */
  mean: number | null
  /** How many scored below {@link FLYWHEEL_LOW_SCORE_BELOW}. */
  lowCount: number
}

/** Why a capability is a bottleneck: its mean, its share of low scores, or its share of clarifications crossed its line. */
export type FlywheelBottleneckReason = 'low_mean' | 'low_rate' | 'clarification_rate'

/**
 * Where a capability stands in a span of days: `disabled` (its skill left the
 * agent), `idle_built` (built, and no turn used it), `bottleneck` (used, and
 * over one of the bottleneck lines), `core_value` (used, and under all).
 */
export type FlywheelCapabilityQuadrant = 'core_value' | 'bottleneck' | 'idle_built' | 'disabled'

/** One capability's statistics over a span of days; merged candidates count under what they were merged into. */
export type FlywheelInsightCapability = {
  capabilityId: string
  /** The skill a built capability stands for. */
  skill?: string
  name: string
  kind: FlywheelCapability['kind']
  enabled: boolean
  quadrant: FlywheelCapabilityQuadrant
  /** The lines a bottleneck crossed; empty for any other quadrant. */
  bottleneckReasons: FlywheelBottleneckReason[]
  clarificationCount: number
  /** `clarificationCount` over the capability's turns; 0 when it has none. */
  clarificationRate: number
  contextLossCount: number
  scores: FlywheelScoreSummary
}

/**
 * Turns that came to one capability right after another of the same session,
 * against the turns that came to it with no capability before them
 * (`targetBaseline`). `baselineDelta` is the two means' difference, null when
 * either is.
 */
export type FlywheelInsightTransition = {
  fromCapabilityId: string
  fromName: string
  toCapabilityId: string
  toName: string
  scores: FlywheelScoreSummary
  targetBaseline: FlywheelScoreSummary
  baselineDelta: number | null
  contextLossCount: number
}

/**
 * Where the judged turns of a span of days ended up, each turn in exactly one
 * place. A turn is placed by the first of these that holds: turned away
 * (`rejected`), failed to run (`errored`, `stopped_by_limit`), a new demand,
 * no built capability matched, context lost, asked for clarification that was
 * not resolved, scored low, and otherwise delivered; `highQualityTurns` is the
 * part of `deliveredTurns` at or above the good line. So `acceptedTurns` is
 * the judged turns less the turned-away and the failed, `matchedTurns` is
 * `acceptedTurns` less the new demands and the unmatched, and `deliveredTurns`
 * is `matchedTurns` less the three losses.
 */
export type FlywheelInsightFunnel = {
  evaluatedTurns: number
  rejectedTurns: number
  runErrorTurns: number
  acceptedTurns: number
  newDemandTurns: number
  unmatchedTurns: number
  matchedTurns: number
  contextLossTurns: number
  clarifyingTurns: number
  lowScoreTurns: number
  deliveredTurns: number
  highQualityTurns: number
}

/** How long the sessions of a span of days ran, each session counted once however many days it crossed. */
export type FlywheelInsightSessionDepth = {
  totalSessions: number
  singleTurnSessions: number
  multiTurnSessions: number
  /** `multiTurnSessions` over `totalSessions`; 0 when there is none. */
  multiTurnRate: number
  /** `singleTurnSessions` over `totalSessions`; 0 when there is none. */
  singleTurnDropoffRate: number
}

/**
 * The turned-away turns of a span of days: a session's first turn
 * (`misdispatch`), a later turn (`normalSwitch`), and, whichever turn, one a
 * judge found wrongly turned away (`falseRejection`, counted only here). Each
 * kind carries up to five question excerpts, absent once their retention ran
 * out.
 */
export type FlywheelInsightRejections = {
  totalRejected: number
  misdispatchCount: number
  misdispatchSamples: string[]
  normalSwitchCount: number
  normalSwitchSamples: string[]
  falseRejectionCount: number
  falseRejectionSamples: string[]
  /** Turned-away turns a judge counted as a new demand. */
  newDemandCount: number
}

/** Where turned-away turns were sent: per handoff key of the agent's diagnosis file, how many turns. */
export type FlywheelInsightHandoffs = {
  totalCount: number
  channels: { key: string; turnCount: number }[]
}

/** What a span of days holds that someone should look at, most severe first. */
export type FlywheelInsightAnomaly = {
  key: 'boundary_violation' | 'system_error' | 'false_rejection' | 'tool_error' | 'verification_failed'
  level: 'P0' | 'P1' | 'P2'
  count: number
}

/** The span of the same length right before the one asked for. */
export type FlywheelInsightPreviousPeriod = FlywheelDayRange & {
  evaluatedTurns: number
  mean: number | null
  /** Judged turns by primary capability id. */
  capabilityCounts: { [capabilityId: string]: number }
}

/** A candidate capability's demand over a span of days. */
export type FlywheelInsightDemand = {
  capabilityId: string
  name: string
  turnCount: number
  sessionCount: number
}

/** One agent's judged turns over a span of days, as the 业务洞察 page reads them. */
export type FlywheelInsightAlignment = FlywheelDayRange & {
  agentId: string
  totals: {
    evaluatedTurns: number
    scoredTurns: number
    mean: number | null
    lowScoreTurns: number
    clarificationTurns: number
    newDemandTurns: number
    contextLossTurns: number
    verificationFailedTurns: number
  }
  /** Every built capability, used or not, and each candidate with a turn in the span; a merged one counts under what it was merged into. */
  capabilities: FlywheelInsightCapability[]
  idleBuiltCount: number
  bottleneckCount: number
  coreValueCount: number
  funnel: FlywheelInsightFunnel
  sessionDepth: FlywheelInsightSessionDepth
  rejections: FlywheelInsightRejections
  handoffs: FlywheelInsightHandoffs
  /** Only the kinds that occurred. */
  anomalies: FlywheelInsightAnomaly[]
  transitions: FlywheelInsightTransition[]
  newDemands: FlywheelInsightDemand[]
  /** Null while the span reaches today, or when the span before it starts before the agent's first judged day. */
  previousPeriod: FlywheelInsightPreviousPeriod | null
}

/** One step of a path: the primary capability of one turn, and the scores of the turns the path's sessions have at that step. */
export type FlywheelInsightPathNode = {
  /** From 1. */
  step: number
  capabilityId: string
  name: string
  scoredCount: number
  mean: number | null
  contextLossCount: number
}

/**
 * The primary capabilities of a session's turns, in turn order, and how many
 * sessions went the same way. Each turn that has a primary capability is one
 * step, so a capability used twice in a row is two steps; a turn without one
 * is no step.
 */
export type FlywheelInsightPath = {
  /** The capability ids joined, which names the path. */
  pathKey: string
  /** The capability names joined by an arrow. */
  label: string
  sessionCount: number
  nodes: FlywheelInsightPathNode[]
}

/**
 * What sessions started with: each session is placed by its first judged turn
 * of the span, under the first of these that holds. The turn was turned away
 * and no judge found that wrong (`rejected`); its primary capability is a
 * built one (`capability`); it is a new demand (`new_demand`); anything else
 * (`other`).
 */
export type FlywheelInsightEntryShare =
  | { kind: 'capability'; capabilityId: string; name: string; count: number; /** `count` over the span's sessions. */ share: number }
  | { kind: 'rejected' | 'new_demand' | 'other'; count: number; share: number }

/**
 * How a session ended, read from its last judged turn of the span; the first
 * that holds, in this order. Turned away at the session's first turn
 * (`first_turn_rejected`) or at a later one (`rejected`), unless a judge found
 * that wrong; wrongly refused (`false_rejection`); crossed a boundary
 * (`boundary_violation`); failed to run (`run_error`); asked for
 * clarification and no judged turn followed (`clarification_unanswered`); no
 * score that counts (`unscored`); then by score: at or above
 * {@link FLYWHEEL_GOOD_MIN_SCORE} (`high_score`), below
 * {@link FLYWHEEL_LOW_SCORE_BELOW} (`low_score`), between them (`fair_score`).
 */
export const FLYWHEEL_SESSION_ENDINGS = [
  'first_turn_rejected',
  'rejected',
  'false_rejection',
  'boundary_violation',
  'run_error',
  'clarification_unanswered',
  'unscored',
  'high_score',
  'fair_score',
  'low_score',
] as const

/** One of {@link FLYWHEEL_SESSION_ENDINGS}. */
export type FlywheelSessionEnding = typeof FLYWHEEL_SESSION_ENDINGS[number]

/** The sessions of a span that ended one way. */
export type FlywheelInsightExitShare = {
  ending: FlywheelSessionEnding
  count: number
  /** `count` over the span's sessions. */
  share: number
}

/** How one agent's sessions moved between capabilities over a span of days. */
export type FlywheelInsightPaths = FlywheelDayRange & {
  agentId: string
  /** The most common paths, most sessions first. */
  paths: FlywheelInsightPath[]
  transitions: FlywheelInsightTransition[]
  sessionDepth: FlywheelInsightSessionDepth
  /** What sessions started with, the six kinds with the most sessions; every session of the span is placed, the six listed or not. */
  entryDistribution: FlywheelInsightEntryShare[]
  /** How sessions ended, most sessions first; every session of the span is in one. */
  exitDistribution: FlywheelInsightExitShare[]
}

/** One agent's new demands over a span of days, and what a demand can be merged into. */
export type FlywheelInsightDemands = FlywheelDayRange & {
  agentId: string
  totalNewDemandTurns: number
  demands: FlywheelInsightDemand[]
  /** Every candidate not merged away, with or without turns in the span. */
  candidates: FlywheelCapability[]
  /** What a candidate may be merged into: the other candidates, and the enabled built capabilities. */
  mergeTargets: FlywheelCapability[]
}

/** One day of an agent's trend. */
export type FlywheelInsightTrendPoint = {
  day: string
  evaluatedCount: number
  /** The day's mean score; null when no score counts. */
  score: number | null
  /** Whether the day has a completed daily report. */
  hasReport: boolean
}

/** One day of an agent's month. */
export type FlywheelInsightCalendarDay = {
  day: string
  evaluatedTurns: number
  hasReport: boolean
}

/** One agent's judged turns over a span of days, by skill, as the overview colors its river. */
export type FlywheelInsightFleetAgent = {
  agentId: string
  turnCount: number
  /** The sum and the count of the scores that count. */
  scoreSum: number
  scoredCount: number
  lowCount: number
  newDemandCount: number
  /** Per primary capability; `skill` is absent for the general answer and for candidates. */
  skills: { skill?: string; name: string; turnCount: number; scoredCount: number; lowCount: number }[]
}

/** Every agent's judged turns over a span of days. */
export type FlywheelInsightFleet = FlywheelDayRange & {
  /** Users with a judged turn, each counted once across agents. */
  userCount: number
  agents: FlywheelInsightFleetAgent[]
}

/** A daily report attempt's states: `pending` (queued or being written), and the two it ends in. */
export const FLYWHEEL_DAILY_REPORT_STATUSES = ['pending', 'completed', 'failed'] as const

/** One of {@link FLYWHEEL_DAILY_REPORT_STATUSES}. */
export type FlywheelDailyReportStatus = typeof FLYWHEEL_DAILY_REPORT_STATUSES[number]

/** The pattern of a daily report's quote mark, `Q` and a number from 1; the report's text cites it in square brackets. */
export const FLYWHEEL_DAILY_REPORT_REF_PATTERN = /^Q[1-9]\d*$/u

/** The turn one quote of a daily report points at, and which judging of it the report read. */
export type FlywheelDailyReportReference = FlywheelTurnRef & {
  /** The quote's mark, matching {@link FLYWHEEL_DAILY_REPORT_REF_PATTERN}. */
  ref: string
  evaluationId: string
  evaluationRevision: number
}

/** How much of a day a daily report covers. */
export type FlywheelDailyReportCoverage = {
  /** The day's requests as the turn metrics count them; null when they could not be read. */
  requestCount: number | null
  evaluatedTurns: number
  scoredTurns: number
  /** Scoring jobs of the day's turns that had not ended when the report was written. */
  unfinishedTurns: number
}

/** What wrote a daily report. */
export type FlywheelDailyReportStamp = {
  /** `provider/model`; absent when no model was called: the day held no judged turn. */
  model?: string
  /** The version of the report prompt, which also covers the report written without a model. */
  promptVersion: string
}

/**
 * One attempt at one agent's report of one day. Revisions count from 1; a
 * failed attempt keeps its revision, and the next attempt takes the next.
 */
export type FlywheelDailyReport = {
  agentId: string
  /** `YYYY-MM-DD` in the agent's time zone. */
  day: string
  revision: number
  status: FlywheelDailyReportStatus
  /** Why a failed attempt failed, for a person; absent once its retention ran out. */
  error?: string
  /** The code a failed attempt's job ended with; absent when the job's row was gone before the attempt was read as given up. */
  errorCode?: string
  /** The report's text; present on a completed attempt until its retention ran out. A report the model stopped writing at its output limit ends with a line that says so. */
  markdown?: string
  /** The quotes the text cites; empty until completed and after retention. */
  references: FlywheelDailyReportReference[]
  /** Present once completed. */
  coverage?: FlywheelDailyReportCoverage
  /** Present once completed. */
  stamp?: FlywheelDailyReportStamp
  createdAt: number
  /** When the attempt ended. */
  generatedAt?: number
}

/** One judged turn a daily report may quote. */
export type FlywheelDailyReportSample = FlywheelDailyReportReference & {
  questionExcerpt: string
  /** The judge's one or two sentences on what happened. */
  summary: string
  capabilityName?: string
  score: number | null
  verdict: FlywheelVerdict
  boundary: FlywheelBoundary
  contextLost: boolean
  clarification: boolean
  /** The name of the candidate capability a new demand was counted under. */
  newDemand?: string
  attributions: FlywheelAttribution[]
}

/** What a judge reads to write one daily report. */
export type FlywheelDailyReportMaterial = {
  agentId: string
  agentName: string
  day: string
  coverage: FlywheelDailyReportCoverage
  /** The day's statistics. */
  alignment: FlywheelInsightAlignment
  /** The turns the report may quote, the most telling first. */
  samples: FlywheelDailyReportSample[]
}

/** What a judge is asked for one daily report. */
export type FlywheelJudgeReportRequest = {
  material: FlywheelDailyReportMaterial
  model: FlywheelJudgeModel
}

/** A daily report as a judge hands it to whoever stores it. */
export type FlywheelDailyReportWriting = {
  markdown: string
  /** The marks of the samples the text cites, each once, in the order first cited; a mark the material does not hold is never among them. */
  citedRefs: string[]
  stamp: FlywheelDailyReportStamp
  modelCalls: number
  usedTokens: number
}

/** What a judge answers for a daily report: the writing, or why there is none. */
export type FlywheelJudgeReportOutcome =
  | { ok: true; report: FlywheelDailyReportWriting }
  | { ok: false; failure: FlywheelJudgeFailure }
