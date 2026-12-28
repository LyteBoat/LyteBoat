/**
 * What a model must answer in the two calls a deep review adds, and how each
 * answer is read: one JSON object, taken leniently from around a code fence,
 * checked against its schema. The skill-rule call answers a compliance score
 * (an integer, or that it cannot be judged, or that no rule of the skill
 * applies), its reason, and the text of the turn it rests on; the
 * next-message call answers one of two signals. A reading either yields the
 * judged values or lists every error, in words a repair request can quote.
 * @module @lyteboat/flywheel-judge/review-output
 */

import { z } from 'zod'
import { FLYWHEEL_MAX_SCORE } from '@lyteboat/contracts/flywheel'
import type { FlywheelNextTurnSignal } from '@lyteboat/contracts/flywheel'
import type { FlywheelJudgeOutputReading } from './judge-output.ts'

/** The most characters kept of an analysis; longer text is cut, not refused. */
const ANALYSIS_MAX_CHARS = 240

/** The most quotes one judgment keeps. */
const MAX_QUOTES = 3

const label = z.string().trim().toLowerCase()

const complianceOutputSchema = z.object({
  skill_compliance: z.object({
    analysis: z.string().trim().min(1).transform(text => text.slice(0, ANALYSIS_MAX_CHARS)),
    score: z.union([z.number().int().min(0).max(FLYWHEEL_MAX_SCORE), label.pipe(z.enum(['unknown', 'not_applicable']))]),
    quotes: z.array(z.string()).nullish(),
  }),
})

const nextTurnOutputSchema = z.object({ next_turn_signal: label.pipe(z.enum(['negative', 'neutral'])) })

/** The skill-rule call's output, validated. */
type FlywheelJudgedCompliance = {
  /** `unknown`: the material does not let the model judge; `not_applicable`: no rule of the skill bears on the turn. */
  score: number | 'unknown' | 'not_applicable'
  analysis: string
  /** The text the score rests on, as the model says it copied it from the turn; not yet checked against the turn. */
  quotes: string[]
}

const JSON_FENCE = /```(?:json)?\s*(.*?)```/su

function parseReviewJson(raw: string): { ok: true; json: unknown } | { ok: false; error: string } {
  let text = raw.trim()
  const fenced = JSON_FENCE.exec(text)?.[1]
  if (fenced !== undefined) text = fenced.trim()
  if (!text.startsWith('{')) {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start >= 0 && end > start) text = text.slice(start, end + 1)
  }
  try {
    return { ok: true, json: JSON.parse(text) }
  } catch (error: unknown) {
    return { ok: false, error: `the output is not one JSON object: ${error instanceof Error ? error.message : String(error)}` }
  }
}

function parseWithSchema<Output>(raw: string, schema: z.ZodType<Output>): { ok: true; output: Output } | { ok: false; errors: string[] } {
  const parsed = parseReviewJson(raw)
  if (!parsed.ok) return { ok: false, errors: [parsed.error] }
  const checked = schema.safeParse(parsed.json)
  if (checked.success) return { ok: true, output: checked.data }
  return { ok: false, errors: checked.error.issues.map(issue => `${issue.path.join('.') || '<root>'}: ${issue.message}`) }
}

/**
 * Read the skill-rule call's raw output.
 * @param raw - the model's text.
 * @returns the compliance judgment, or every reason the output is refused; a score that is not a whole number from 0 to 5 is refused.
 */
export function readFlywheelComplianceOutput(raw: string): FlywheelJudgeOutputReading<FlywheelJudgedCompliance> {
  const parsed = parseWithSchema(raw, complianceOutputSchema)
  if (!parsed.ok) return parsed
  const { analysis, score, quotes } = parsed.output.skill_compliance
  const kept = [...new Set((quotes ?? []).map(quote => quote.trim()).filter(quote => quote !== ''))].slice(0, MAX_QUOTES)
  return { ok: true, judged: { score, analysis, quotes: kept } }
}

/**
 * Read the next-message call's raw output.
 * @param raw - the model's text.
 * @returns `negative` or `neutral`, or every reason the output is refused.
 */
export function readFlywheelNextTurnOutput(raw: string): FlywheelJudgeOutputReading<Exclude<FlywheelNextTurnSignal, 'absent'>> {
  const parsed = parseWithSchema(raw, nextTurnOutputSchema)
  return parsed.ok ? { ok: true, judged: parsed.output.next_turn_signal } : parsed
}
