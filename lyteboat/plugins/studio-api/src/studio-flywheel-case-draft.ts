/**
 * An issue's eval case draft as the session log gives it, and the texts of a
 * case with the configured formats taken out. The draft's messages are the
 * earlier questions of the session and then the issue's own; replies are not
 * part of a case. What the turn did (its active skill, the tools it called,
 * the cards it showed, that it was turned away) becomes what the case
 * expects, unless the issue's category says the turn itself went the wrong
 * way: then what was observed is the fault, and the draft expects nothing.
 * The draft names the request context's keys and never holds a value.
 * @module @lyteboat/studio-api/studio-flywheel-case-draft
 */

import type { FlywheelCaseDraft, FlywheelFailureCategory, FlywheelIssue, FlywheelTurnMaterial } from '@lyteboat/contracts/flywheel'
import type { StudioEvalExpect } from '@lyteboat/contracts/studio'
import { redactStudioFlywheelText, type StudioFlywheelRedactions } from './studio-flywheel-redaction.ts'

/** dsh's tool that loads a skill: a step of routing, which the `skill` expectation already covers. */
const SKILL_LOAD_TOOL = 'skill'

/** The categories that say the turn took the wrong path: its skill, tools, cards, and outcome are what went wrong. */
const WRONG_PATH_CATEGORIES: ReadonlySet<FlywheelFailureCategory> = new Set<FlywheelFailureCategory>(['skill_selection', 'tool_misuse', 'tool_arguments', 'admission', 'run_failure', 'loop_runaway'])

/** The messages of a case and what its last one must show. */
interface StudioFlywheelCaseTexts {
  turns: { message: string }[]
  expect: StudioEvalExpect
}

function observedExpectOf(material: FlywheelTurnMaterial): StudioEvalExpect {
  const calledTools = [...new Set(material.items.flatMap(item => item.kind === 'tool' && item.name !== SKILL_LOAD_TOOL ? [item.name] : []))]
  const cardAreas = material.items.flatMap(item => item.kind === 'card' ? [item.area] : [])
  return {
    ...material.activeSkill === undefined ? {} : { skill: material.activeSkill },
    ...calledTools.length === 0 ? {} : { tools: { called: calledTools } },
    ...cardAreas.length === 0 ? {} : { cards: { areas: cardAreas } },
    ...material.outcome === 'rejected' ? { outcome: material.outcome } : {},
  }
}

/**
 * @param issue - the issue; a person's corrected category counts before the review's own.
 * @param material - the issue's turn, read with the earlier exchanges a case may carry.
 * @returns the draft read off the log, not yet redacted.
 */
export function studioFlywheelCaseDraftOf(issue: Pick<FlywheelIssue, 'failureCategory' | 'categoryOverride'>, material: FlywheelTurnMaterial): FlywheelCaseDraft {
  const category = issue.categoryOverride ?? issue.failureCategory
  const earlierQuestions = material.prior.map(exchange => exchange.question).filter(question => question.trim() !== '')
  return {
    contextKeys: material.contextKeys,
    turns: [...earlierQuestions, material.question].map(message => ({ message })),
    expect: category !== undefined && WRONG_PATH_CATEGORIES.has(category) ? {} : observedExpectOf(material),
    writtenByModel: false,
  }
}

/**
 * @param texts - a case's messages and expectations.
 * @param redactions - the compiled formats.
 * @returns the same with the formats taken out of every message and of every text the answer is checked against; names of skills, tools, and card areas are left as they are.
 */
export function redactStudioFlywheelCaseTexts(texts: StudioFlywheelCaseTexts, redactions: StudioFlywheelRedactions): StudioFlywheelCaseTexts {
  const redacted = (text: string): string => redactStudioFlywheelText(text, redactions).text
  const { text: answerChecks, ...otherChecks } = texts.expect
  return {
    turns: texts.turns.map(turn => ({ message: redacted(turn.message) })),
    expect: answerChecks === undefined
      ? otherChecks
      : {
          ...otherChecks,
          text: {
            ...answerChecks.includes === undefined ? {} : { includes: answerChecks.includes.map(redacted) },
            ...answerChecks.excludes === undefined ? {} : { excludes: answerChecks.excludes.map(redacted) },
            ...answerChecks.matches === undefined ? {} : { matches: redacted(answerChecks.matches) },
          },
        },
  }
}
