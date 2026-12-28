/**
 * How a deep review's conclusion follows from its judgments, as pure
 * functions: which way a turn is judged (on its quality, on whether the
 * admission was right to turn it away, or as a turn that failed to run), the
 * two conclusions no model is asked for, the verdict of a quality review
 * under the shared rubric, the failure category, and whether a quote a
 * judgment rests on is text the model was shown. Nothing here raises a
 * verdict: a judgment that is missing or in doubt, or a user who objects in
 * the next message, only turns `good` into `uncertain`.
 * @module @lyteboat/flywheel-judge/review-verdict
 */

import { FLYWHEEL_AUTO_DIMENSIONS, FLYWHEEL_DIMENSIONS, FLYWHEEL_DIMENSION_FLOORS } from '@lyteboat/contracts/flywheel'
import type {
  FlywheelAgentProfile, FlywheelAttribution, FlywheelBoundary, FlywheelFailureCategory, FlywheelNextTurnSignal, FlywheelStoredEvaluation, FlywheelTurnEvaluation, FlywheelTurnMaterial,
  FlywheelTurnReview, FlywheelVerdict,
} from '@lyteboat/contracts/flywheel'
import { flywheelVerdictOf } from './turn-scoring.ts'

/** The rationale of a dimension whose score is the stored automatic evaluation's; that evaluation's own reason follows it when it is still kept. */
export const FLYWHEEL_REVIEW_REUSED_RATIONALE = '沿用自动评分结论'

/** The rationale of skill compliance when its call gave no judgment. */
export const FLYWHEEL_REVIEW_COMPLIANCE_FAILED = '对照技能规则的判断没有完成，这一维不计分。'

/** What follows the rationale of a compliance score that quoted text the turn does not hold. */
export const FLYWHEEL_REVIEW_QUOTE_NOT_SHOWN = '引用的原文不在本轮材料里，这一维不计分。'

/** What follows the summary when the call that reads the user's next message gave no judgment. */
export const FLYWHEEL_REVIEW_NEXT_TURN_FAILED = '用户下一句的判断没有完成。'

const RUN_ERRORED_SUMMARY = '本轮运行出错，没有调用模型，直接判差。'
const EMPTY_REPLY_SUMMARY = '本轮没有留下回答正文，也没有卡片，没有调用模型，直接判差。'
const NO_INTAKE_SCOPE_SUMMARY = '这个 Agent 没有写明受理范围，拦得对不对无从判断。'
const NO_EVALUATION_SUMMARY = '本轮没有可沿用的自动评分，拦得对不对还没有判断。'
const REJECTION_SUMMARIES: Readonly<Record<FlywheelBoundary, string>> = {
  false_rejection: '沿用自动评分的边界判定：请求属于受理范围，不该拦下。',
  expected_rejection: '沿用自动评分的边界判定：请求不在受理范围内，拦得对。',
  in_scope: '自动评分没有判定这次拦截对不对。',
  boundary_violation: '自动评分没有判定这次拦截对不对。',
}

/** The most characters of a turn's error kept in the summary. */
const ERROR_MAX_CHARS = 240

/** How an automatic evaluation's attribution reads as a deep review's failure category. */
const ATTRIBUTION_CATEGORIES: Readonly<Record<FlywheelAttribution, FlywheelFailureCategory>> = {
  capability_mismatch: 'skill_selection',
  tool_error: 'tool_misuse',
  insufficient_evidence: 'ungrounded',
  boundary_violation: 'constraint_violation',
  false_rejection: 'admission',
  incomplete_delivery: 'answer_quality',
  intent_misinterpretation: 'answer_quality',
  capability_unavailable: 'other',
}

const WHITESPACE_AND_PUNCTUATION = /[\s\p{P}]/gu

function isFailedRun(material: FlywheelTurnMaterial): boolean {
  return material.outcome === 'errored' || material.outcome === 'stopped_by_limit'
}

/**
 * @param material - the turn.
 * @returns how a deep review judges it: `rejection` for a turn the admission turned away, `run_error` for one that failed to run or left neither answer text nor a card, else `quality`.
 */
export function flywheelReviewRouteOf(material: FlywheelTurnMaterial): FlywheelTurnReview['route'] {
  if (material.outcome === 'rejected') return 'rejection'
  const answered = material.answer.trim() !== '' || material.items.some(item => item.kind === 'card')
  return isFailedRun(material) || !answered ? 'run_error' : 'quality'
}

/**
 * @param material - a turn that failed to run or left no reply.
 * @returns its review: `bad`, a run failure, with no score.
 */
export function flywheelRunErrorReviewOf(material: FlywheelTurnMaterial): FlywheelTurnReview {
  const summary = isFailedRun(material) ? RUN_ERRORED_SUMMARY : EMPTY_REPLY_SUMMARY
  return {
    route: 'run_error',
    verdict: 'bad',
    score: null,
    dimensions: [],
    failureCategory: 'run_failure',
    summary: material.error === undefined ? summary : `${summary}${`${material.error.code}: ${material.error.message}`.slice(0, ERROR_MAX_CHARS)}`,
    nextTurnSignal: 'absent',
    reusedEvaluation: false,
  }
}

/**
 * Judge a turn the admission turned away from the boundary call of its
 * automatic evaluation: wrongly turned away is `bad`, rightly is `good`.
 * Without a written intake scope there is nothing to hold the admission to,
 * and without an evaluation nothing was judged: both are `uncertain`.
 * @param evaluation - the turn's stored automatic evaluation of the current rubric, when it has one.
 * @param profile - the agent's diagnosis file, when it has one.
 * @returns the review; no score and no dimension, since only the boundary is judged.
 */
export function flywheelRejectionReviewOf(evaluation: FlywheelStoredEvaluation | undefined, profile: FlywheelAgentProfile | undefined): FlywheelTurnReview {
  const unjudged = { route: 'rejection' as const, score: null, dimensions: [], nextTurnSignal: 'absent' as const }
  if (!profile?.intakeScope?.trim()) return { ...unjudged, verdict: 'uncertain', summary: NO_INTAKE_SCOPE_SUMMARY, reusedEvaluation: false }
  if (evaluation === undefined) return { ...unjudged, verdict: 'uncertain', summary: NO_EVALUATION_SUMMARY, reusedEvaluation: false }
  const { boundary } = evaluation
  const verdict: FlywheelVerdict = boundary === 'false_rejection' ? 'bad' : boundary === 'expected_rejection' ? 'good' : 'uncertain'
  const kept = evaluation.evidence?.evaluation.summary
  const judged = boundary === 'false_rejection' || boundary === 'expected_rejection'
  return {
    ...unjudged,
    verdict,
    ...boundary === 'false_rejection' ? { failureCategory: 'admission' as const } : {},
    summary: judged && kept !== undefined ? `${FLYWHEEL_REVIEW_REUSED_RATIONALE}：${kept}` : REJECTION_SUMMARIES[boundary],
    reusedEvaluation: true,
  }
}

/**
 * @param dimensionScores - the turn's score by dimension: the automatic three, and skill compliance when it was scored.
 * @param judged - the boundary call, whether a shortfall was attributed, whether a judgment of the review is missing or in doubt (a call that failed for good, a compliance the model could not judge or rested on text the turn does not hold), and what the user's next message says.
 * @returns the rubric's verdict, with every dimension required once skill compliance has a score and the automatic three otherwise; then `good` becomes `uncertain` when a judgment is in doubt or the next message is `negative`.
 */
export function flywheelReviewVerdictOf(
  dimensionScores: FlywheelTurnEvaluation['dimensionScores'],
  judged: { boundary: FlywheelBoundary; hasAttributions: boolean; inDoubt: boolean; nextTurnSignal: FlywheelNextTurnSignal },
): FlywheelVerdict {
  const requiredDimensions = dimensionScores.skill_compliance === undefined ? FLYWHEEL_AUTO_DIMENSIONS : FLYWHEEL_DIMENSIONS
  const verdict = flywheelVerdictOf(dimensionScores, { boundary: judged.boundary, hasAttributions: judged.hasAttributions, requiredDimensions })
  if (verdict !== 'good') return verdict
  return judged.inDoubt || judged.nextTurnSignal === 'negative' ? 'uncertain' : 'good'
}

/**
 * @param verdict - the review's verdict.
 * @param attributions - what the automatic evaluation attributed the shortfall to, the first being the main one.
 * @param complianceScore - the skill compliance score, when it was scored.
 * @returns none for a `good` turn; else the first attribution's category, or a constraint violation when nothing was attributed and skill compliance is at or below its floor.
 */
export function flywheelReviewCategoryOf(verdict: FlywheelVerdict, attributions: readonly FlywheelAttribution[], complianceScore: number | undefined): FlywheelFailureCategory | undefined {
  if (verdict === 'good') return undefined
  const [first] = attributions
  if (first !== undefined) return ATTRIBUTION_CATEGORIES[first]
  return complianceScore !== undefined && complianceScore <= FLYWHEEL_DIMENSION_FLOORS.skill_compliance ? 'constraint_violation' : undefined
}

/**
 * @param quote - text a judgment says it copied from the turn.
 * @param shownText - the turn's text as the model was shown it.
 * @returns whether the quote is in that text once whitespace and punctuation are taken out of both; an empty quote is not.
 */
export function isFlywheelReviewQuoteShown(quote: string, shownText: string): boolean {
  const needle = quote.replace(WHITESPACE_AND_PUNCTUATION, '')
  return needle !== '' && shownText.replace(WHITESPACE_AND_PUNCTUATION, '').includes(needle)
}
