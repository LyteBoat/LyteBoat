/**
 * The turns judged without a model: one that errored or stopped at a limit,
 * and one that left neither answer text nor a card. Each scores 0 on task
 * resolution, which makes it `bad` by the rubric's own floor. A turn the
 * admission turned away is never one of them: whether it was right to turn
 * the request away is a model's call, with or without a reply.
 * @module @lyteboat/flywheel-judge/turn-without-model
 */

import { FLYWHEEL_AUTO_DIMENSIONS, FLYWHEEL_RUBRIC_VERSION } from '@lyteboat/contracts/flywheel'
import type { FlywheelAttribution, FlywheelTurnEvaluation, FlywheelTurnJudging, FlywheelTurnMaterial } from '@lyteboat/contracts/flywheel'
import { FLYWHEEL_JUDGE_EMPTY_SUMMARY, FLYWHEEL_JUDGE_ERRORED_SUMMARY, FLYWHEEL_JUDGE_PROMPT_VERSION } from './judge-prompt.ts'
import { flywheelItemExcerpt } from './turn-layout.ts'
import { flywheelTotalScoreOf, flywheelVerdictOf } from './turn-scoring.ts'

/** The `stamp.model` of a judging no model made. */
const FLYWHEEL_JUDGE_NO_MODEL = 'none'

/** The most items a judging without a model keeps as evidence: the question and the tool calls that failed. */
const MAX_EVIDENCE_ITEMS = 3

/** The most characters of the turn's error kept as the attribution's explanation. */
const EXPLANATION_MAX_CHARS = 240

/**
 * @param material - the turn.
 * @param evidenceExcerptMaxChars - the limit of one evidence excerpt.
 * @returns the turn's judging when no model is needed, else undefined.
 */
export function judgeFlywheelTurnWithoutModel(material: FlywheelTurnMaterial, evidenceExcerptMaxChars: number): FlywheelTurnJudging | undefined {
  const failed = material.outcome === 'errored' || material.outcome === 'stopped_by_limit'
  const answered = material.answer.trim() !== '' || material.items.some(item => item.kind === 'card')
  if (!failed && (answered || material.outcome === 'rejected')) return undefined
  const summary = failed ? FLYWHEEL_JUDGE_ERRORED_SUMMARY : FLYWHEEL_JUDGE_EMPTY_SUMMARY
  const failedTools = material.items.filter(item => item.kind === 'tool' && item.isError)
  const category: FlywheelAttribution = failed && failedTools.length > 0 ? 'tool_error' : 'incomplete_delivery'
  const explanation = material.error === undefined ? summary : `${material.error.code}: ${material.error.message}`.slice(0, EXPLANATION_MAX_CHARS)
  const dimensionScores: FlywheelTurnEvaluation['dimensionScores'] = { task_resolution: 0 }
  const cited = [...material.items.filter(item => item.kind === 'user'), ...failedTools].slice(0, MAX_EVIDENCE_ITEMS)
  return {
    evaluation: {
      boundary: 'in_scope',
      summary,
      capabilities: [],
      dimensionScores,
      score: flywheelTotalScoreOf(dimensionScores),
      verdict: flywheelVerdictOf(dimensionScores, { boundary: 'in_scope', hasAttributions: true, requiredDimensions: FLYWHEEL_AUTO_DIMENSIONS }),
      verification: 'light_only',
      attributions: [{ category, explanation }],
      evidence: cited.map(item => ({ seq: item.seq, role: item.kind, excerpt: flywheelItemExcerpt(item, evidenceExcerptMaxChars) })),
    },
    stamp: { model: FLYWHEEL_JUDGE_NO_MODEL, rubricVersion: FLYWHEEL_RUBRIC_VERSION, promptVersion: FLYWHEEL_JUDGE_PROMPT_VERSION },
    modelCalls: 0,
    usedTokens: 0,
    rawOutputs: [],
    cuts: [],
  }
}
