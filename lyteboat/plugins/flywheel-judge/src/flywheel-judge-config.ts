/**
 * The flywheel judge's settings: how much of each part of a turn, and of the
 * turn as a whole, a model is shown, how long its answer may be, and how often
 * a rejected answer is sent back for repair; for a daily report, how much
 * material the model reads and how long it may write; how much of a skill's
 * own text a review reads; and how long an eval case draft may be. The model is not a setting: it arrives with each request.
 * @module @lyteboat/flywheel-judge/flywheel-judge-config
 */

import z from '@deepseek-ai/schemastery'

/** The judge's validated config; every field but `reasoningEffort` has a default. */
export interface FlywheelJudgeConfig {
  /** The most characters of the turn's question and of each assistant text. */
  questionMaxChars: number
  answerMaxChars: number
  /** The most characters of the earlier exchanges, shared evenly among them. */
  priorMaxChars: number
  /** The most characters of one tool call's arguments, and of its result. */
  toolItemMaxChars: number
  /** The most characters of all tool arguments and results together; over it, each is cut to an even share. */
  toolTraceMaxChars: number
  /** The most characters of one card's text. */
  cardTextMaxChars: number
  /** The most items of one turn; over it, the items after the first question and before the latest ones are left out. At least 2: the question and the answer. */
  maxTurnItems: number
  /** The most characters of one turn's items together, each already cut to its own limit; over it, items are left out the same way. */
  maxTurnChars: number
  /** The most characters of one tool result in the verification call, which reads the results the first call asked for. */
  verificationToolResultMaxChars: number
  /** The most characters of the agent's diagnosis file in the prompt. */
  profileMaxChars: number
  /** The most characters of the capability directory; built capabilities always stay, candidates fill what is left. */
  directoryMaxChars: number
  /** The most characters of one cited item kept as evidence. */
  evidenceExcerptMaxChars: number
  /** The output-token ceiling of each model call. */
  maxOutputTokens: number
  /** How many times an output that fails validation is sent back for repair. */
  repairRounds: number
  /** How long one model call may take before it counts as a provider error. */
  callTimeoutMs: number
  /** The most characters of a daily report's material; over it, sample turns are left out from the end, the statistics never. */
  reportMaterialMaxChars: number
  /** The output-token ceiling of the call that writes a daily report, and how long that call may take. */
  reportMaxOutputTokens: number
  reportCallTimeoutMs: number
  /** The most characters of the active skill's own text a review's skill-rule call reads. */
  reviewSkillTextMaxChars: number
  /** The output-token ceiling of the call that drafts an eval case. */
  caseDraftMaxOutputTokens: number
  /** The temperature of every call, a report's included. */
  temperature: number
  /**
   * The reasoning effort every call requests, an id the route's adapter
   * defines. Absent: the route's default, whose thinking spends from
   * `maxOutputTokens` (from `reportMaxOutputTokens` for a report).
   */
  reasoningEffort?: string
}

/** The schema of {@link FlywheelJudgeConfig}: a row writes any part of it, and the defaults fill the rest. */
export const flywheelJudgeConfigSchema: z<Partial<FlywheelJudgeConfig>, FlywheelJudgeConfig> = z.object({
  questionMaxChars: z.natural().min(1).default(2_000),
  answerMaxChars: z.natural().min(1).default(6_000),
  priorMaxChars: z.natural().default(3_000),
  toolItemMaxChars: z.natural().min(1).default(1_500),
  toolTraceMaxChars: z.natural().min(1).default(8_000),
  cardTextMaxChars: z.natural().min(1).default(1_500),
  maxTurnItems: z.natural().min(2).default(32),
  maxTurnChars: z.natural().min(1).default(12_000),
  verificationToolResultMaxChars: z.natural().min(1).default(6_000),
  profileMaxChars: z.natural().default(3_500),
  directoryMaxChars: z.natural().default(8_000),
  evidenceExcerptMaxChars: z.natural().min(1).default(600),
  maxOutputTokens: z.natural().min(1).default(2_048),
  repairRounds: z.natural().default(1),
  callTimeoutMs: z.natural().min(1).default(120_000),
  reportMaterialMaxChars: z.natural().min(1).default(32_000),
  reportMaxOutputTokens: z.natural().min(1).default(8_192),
  reportCallTimeoutMs: z.natural().min(1).default(300_000),
  reviewSkillTextMaxChars: z.natural().min(1).default(6_000),
  caseDraftMaxOutputTokens: z.natural().min(1).default(4_096),
  temperature: z.number().min(0).default(0),
  reasoningEffort: z.string().min(1),
})
