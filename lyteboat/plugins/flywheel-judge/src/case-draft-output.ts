/**
 * What a model must answer for an eval case draft, and how the answer is
 * read: one JSON object, taken leniently from around a code fence, with the
 * questions and the target turn's expectations over the kinds an eval case
 * can check. A reading either yields the questions and the expectations or
 * lists every error, in words a repair request can quote: an expectation that
 * names a skill or a tool the agent does not have, a target question without
 * text, more questions than the model was shown, an earlier question it was
 * not shown, a pattern that does not compile, and an expectation that checks
 * nothing.
 * @module @lyteboat/flywheel-judge/case-draft-output
 */

import { z } from 'zod'
import type { FlywheelCaseDraft } from '@lyteboat/contracts/flywheel'
import { studioEvalExpectSchema } from '@lyteboat/contracts/studio'
import type { StudioEvalExpect } from '@lyteboat/contracts/studio'
import { parseFlywheelJudgeOutput } from './judge-output.ts'
import type { FlywheelJudgeOutputReading } from './judge-output.ts'

const caseDraftOutputSchema = z.object({
  turns: z.array(z.object({ message: z.string() })).min(1),
  expect: studioEvalExpectSchema,
})

/** What an eval case draft's output may name, and the questions it may hold before the target. */
type FlywheelCaseDraftOutputNames = {
  skills: ReadonlySet<string>
  tools: ReadonlySet<string>
  /** The earlier questions as the model was shown them. */
  priorQuestions: readonly string[]
}

const WHITESPACE = /\s+/gu

/** Whether a draft's earlier question is one the model was shown, or a part of one; whitespace does not count. */
function isPriorQuestion(message: string, priorQuestions: readonly string[]): boolean {
  const wanted = message.replace(WHITESPACE, '')
  return priorQuestions.some(question => question.replace(WHITESPACE, '').includes(wanted))
}

function listed(names: readonly string[] | undefined): boolean {
  return names !== undefined && names.length > 0
}

/** Whether an expectation makes at least one check; a list without an entry checks nothing. */
function hasExpectation(expect: StudioEvalExpect): boolean {
  return expect.skill !== undefined
    || listed(expect.tools?.called) || listed(expect.tools?.not_called)
    || expect.cards?.areas !== undefined || expect.cards?.count !== undefined
    || expect.outcome !== undefined
    || listed(expect.text?.includes) || listed(expect.text?.excludes) || expect.text?.matches !== undefined
    || expect.model_requests?.min !== undefined || expect.model_requests?.max !== undefined
}

/** @returns why a pattern does not compile as the eval runner compiles it, or undefined when it does. */
function patternErrorOf(pattern: string): string | undefined {
  try {
    return new RegExp(pattern, 'u') instanceof RegExp ? undefined : 'not a pattern'
  } catch (error: unknown) {
    return error instanceof Error ? error.message : String(error)
  }
}

function expectationErrorsOf(expect: StudioEvalExpect, names: FlywheelCaseDraftOutputNames): string[] {
  const errors: string[] = []
  if (typeof expect.skill === 'string' && !names.skills.has(expect.skill)) errors.push(`expect.skill: ${JSON.stringify(expect.skill)} is not a skill of the agent`)
  for (const field of ['called', 'not_called'] as const) {
    const unknown = (expect.tools?.[field] ?? []).filter(tool => !names.tools.has(tool))
    if (unknown.length > 0) errors.push(`expect.tools.${field}: ${unknown.map(tool => JSON.stringify(tool)).join(', ')} ${unknown.length === 1 ? 'is not a tool' : 'are not tools'} of the agent`)
  }
  const patternError = expect.text?.matches === undefined ? undefined : patternErrorOf(expect.text.matches)
  if (patternError !== undefined) errors.push(`expect.text.matches: not a regular expression: ${patternError}`)
  const { min, max } = expect.model_requests ?? {}
  if (min !== undefined && max !== undefined && min > max) errors.push('expect.model_requests: min is above max')
  if (!hasExpectation(expect)) errors.push('expect: at least one expectation is needed')
  return errors
}

/**
 * Read the eval case draft's raw output.
 * @param raw - the model's text.
 * @param names - the skills and tools an expectation may name, and the earlier questions the draft may hold.
 * @returns the questions, an earlier one without text left out, and the expectations; or every reason the output is refused.
 */
export function readFlywheelCaseDraftOutput(raw: string, names: FlywheelCaseDraftOutputNames): FlywheelJudgeOutputReading<Pick<FlywheelCaseDraft, 'turns' | 'expect'>> {
  const parsed = parseFlywheelJudgeOutput(raw, caseDraftOutputSchema)
  if (!parsed.ok) return parsed
  const { turns, expect } = parsed.output
  const errors: string[] = []
  const messages = turns.map(turn => turn.message.trim())
  if (messages.at(-1) === '') errors.push('turns: the last question, the target turn\'s, has no text')
  const maxTurns = names.priorQuestions.length + 1
  if (messages.length > maxTurns) errors.push(`turns: at most ${String(maxTurns)}, the earlier questions shown and the target turn's`)
  for (const [position, message] of messages.slice(0, -1).entries()) {
    if (message !== '' && !isPriorQuestion(message, names.priorQuestions)) errors.push(`turns.${String(position)}.message: not an earlier question shown, nor a part of one; copy one of prior_questions or leave the item out`)
  }
  errors.push(...expectationErrorsOf(expect, names))
  if (errors.length > 0) return { ok: false, errors }
  const kept = messages.filter((message, position) => message !== '' || position === messages.length - 1)
  return { ok: true, judged: { turns: kept.map(message => ({ message })), expect } }
}
