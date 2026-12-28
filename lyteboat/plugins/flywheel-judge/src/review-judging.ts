/**
 * A deep review of one turn: the turn is judged on the question and the
 * answer alone (its stored automatic evaluation, when it has one), against
 * the active skill's own text, and by the user's next message; the three
 * judgments make one verdict under the shared rubric. A turn the admission
 * turned away is judged on whether that was right, and one that failed to run
 * is `bad` without a model call.
 *
 * The model is asked only for what the review does not have: nothing for a
 * turn that is not judged on its quality, the automatic scoring's own calls
 * when no evaluation of the current rubric is stored, the skill-rule call
 * when the turn had a skill, and the next-message call when the session has
 * a next message. The last two run side by side. Automatic scoring's failure
 * is the review's. A skill-rule or next-message call that fails in a way
 * another try can get past fails the review as retryable, as the caller's
 * abort does, and one that finds no provider for the model fails it for
 * good; any other failure is of that call alone and leaves its judgment out,
 * which keeps the turn from being `good`.
 * @module @lyteboat/flywheel-judge/review-judging
 */

import { FLYWHEEL_AUTO_DIMENSIONS, FLYWHEEL_REVIEW_PROMPT_VERSION, FLYWHEEL_RUBRIC_VERSION } from '@lyteboat/contracts/flywheel'
import type {
  FlywheelAttribution, FlywheelBoundary, FlywheelJudgeFailure, FlywheelJudgeOutcome, FlywheelJudgeReviewOutcome, FlywheelJudgeReviewRequest, FlywheelJudgeTurnRequest, FlywheelNextTurnSignal,
  FlywheelReviewJudging, FlywheelStoredEvaluation, FlywheelTurnEvaluation, FlywheelTurnReview,
} from '@lyteboat/contracts/flywheel'
import { readFlywheelComplianceOutput, readFlywheelNextTurnOutput } from './review-output.ts'
import {
  FLYWHEEL_REVIEW_COMPLIANCE_REPAIR_SYSTEM, FLYWHEEL_REVIEW_COMPLIANCE_SYSTEM, FLYWHEEL_REVIEW_NEXT_TURN_REPAIR_SYSTEM, FLYWHEEL_REVIEW_NEXT_TURN_SYSTEM, layOutFlywheelCompliance,
  layOutFlywheelNextTurn,
} from './review-prompt.ts'
import {
  FLYWHEEL_REVIEW_COMPLIANCE_FAILED, FLYWHEEL_REVIEW_NEXT_TURN_FAILED, FLYWHEEL_REVIEW_QUOTE_NOT_SHOWN, FLYWHEEL_REVIEW_REUSED_RATIONALE, flywheelRejectionReviewOf, flywheelReviewCategoryOf,
  flywheelReviewRouteOf, flywheelReviewVerdictOf, flywheelRunErrorReviewOf, isFlywheelReviewQuoteShown,
} from './review-verdict.ts'
import { flywheelTotalScoreOf } from './turn-scoring.ts'
import { callFlywheelJudgeValidated } from './validated-model-call.ts'
import type { FlywheelJudgeCallFailure, FlywheelJudgeCalls, FlywheelJudgingCost } from './validated-model-call.ts'

/** What the service lends a review: the judge's calls, and automatic scoring for a turn without a stored evaluation. */
type FlywheelReviewCalls = FlywheelJudgeCalls & { evaluateTurn(request: FlywheelJudgeTurnRequest, signal: AbortSignal): Promise<FlywheelJudgeOutcome> }

/** The `stamp.model` of a review no model was asked for. */
const FLYWHEEL_REVIEW_NO_MODEL = 'none'

type FlywheelReviewDimension = FlywheelTurnReview['dimensions'][number]

/** The judgment on the question and the answer alone: the automatic evaluation, stored or made for the review. */
type FlywheelFirstJudgment = {
  boundary: FlywheelBoundary
  /** The automatic dimensions' scores; an unjudged one is absent. */
  dimensionScores: FlywheelTurnEvaluation['dimensionScores']
  attributions: FlywheelAttribution[]
  summary: string
  dimensions: FlywheelReviewDimension[]
  reused: boolean
}

/** How one of the review's own calls ended: not needed, with its judged values, or with a failure that leaves its judgment out. */
type FlywheelReviewCall<Judged> =
  | { kind: 'skipped' }
  | { kind: 'judged'; judged: Judged; cost: FlywheelJudgingCost }
  | { kind: 'failed'; failure: FlywheelJudgeCallFailure; cost: FlywheelJudgingCost }

function addCost(total: FlywheelJudgingCost, cost: FlywheelJudgingCost): void {
  total.modelCalls += cost.modelCalls
  total.usedTokens += cost.usedTokens
  total.rawOutputs.push(...cost.rawOutputs)
}

function judgedWithoutModel(review: FlywheelTurnReview): FlywheelJudgeReviewOutcome {
  return { ok: true, judging: { review, stamp: { model: FLYWHEEL_REVIEW_NO_MODEL, rubricVersion: FLYWHEEL_RUBRIC_VERSION, promptVersion: FLYWHEEL_REVIEW_PROMPT_VERSION }, modelCalls: 0, usedTokens: 0, rawOutputs: [] } }
}

/**
 * The automatic dimensions as a review lists them: each score with the reason
 * and the cited text of the capability it comes from, the lowest-scored one.
 * A reused evaluation's task resolution carries the evaluation's summary.
 * @param detail - the evaluation's long text; absent once it was purged.
 */
function automaticDimensionsOf(dimensionScores: FlywheelTurnEvaluation['dimensionScores'], detail: FlywheelTurnEvaluation | undefined, reused: boolean): FlywheelReviewDimension[] {
  const excerpts = new Map(detail?.evidence.map(cited => [cited.seq, cited.excerpt]))
  return FLYWHEEL_AUTO_DIMENSIONS.map((dimension): FlywheelReviewDimension => {
    const score = dimensionScores[dimension] ?? null
    const judged = (detail?.capabilities ?? []).flatMap((capability) => {
      const scored = capability.dimensions[dimension]
      return scored === undefined ? [] : [scored]
    })
    const basis = judged.find(scored => scored.score === score) ?? judged[0]
    const reason = (reused && dimension === 'task_resolution' ? undefined : basis?.reason) ?? detail?.summary
    return {
      dimension,
      score,
      rationale: reused ? (reason === undefined ? FLYWHEEL_REVIEW_REUSED_RATIONALE : `${FLYWHEEL_REVIEW_REUSED_RATIONALE}：${reason}`) : reason ?? '',
      evidence: (basis?.evidence ?? []).flatMap((seq) => {
        const excerpt = excerpts.get(seq)
        return excerpt === undefined ? [] : [excerpt]
      }),
    }
  })
}

function firstJudgmentOf(scored: Pick<FlywheelTurnEvaluation, 'boundary' | 'dimensionScores'>, attributions: FlywheelAttribution[], detail: FlywheelTurnEvaluation | undefined, reused: boolean): FlywheelFirstJudgment {
  const dimensionScores: FlywheelTurnEvaluation['dimensionScores'] = {}
  for (const dimension of FLYWHEEL_AUTO_DIMENSIONS) {
    const score = scored.dimensionScores[dimension]
    if (score !== undefined) dimensionScores[dimension] = score
  }
  return {
    boundary: scored.boundary,
    dimensionScores,
    attributions,
    summary: detail?.summary ?? FLYWHEEL_REVIEW_REUSED_RATIONALE,
    dimensions: automaticDimensionsOf(dimensionScores, detail, reused),
    reused,
  }
}

/** @returns the stored evaluation a quality review takes its first judgment from: one of the current rubric that scored task resolution. */
function reusableEvaluationOf(evaluation: FlywheelStoredEvaluation | undefined): FlywheelStoredEvaluation | undefined {
  return evaluation?.dimensionScores.task_resolution === undefined ? undefined : evaluation
}

async function judgeCompliance(calls: FlywheelReviewCalls, request: FlywheelJudgeReviewRequest, signal: AbortSignal): Promise<FlywheelReviewCall<{ dimension: FlywheelReviewDimension; inDoubt: boolean }>> {
  const { material, skillText } = request
  if (skillText === undefined) return { kind: 'skipped' }
  const cost: FlywheelJudgingCost = { modelCalls: 0, usedTokens: 0, rawOutputs: [] }
  const layout = layOutFlywheelCompliance(material, skillText, calls.judgeConfig)
  const answered = await callFlywheelJudgeValidated(calls, {
    system: FLYWHEEL_REVIEW_COMPLIANCE_SYSTEM,
    repairSystem: FLYWHEEL_REVIEW_COMPLIANCE_REPAIR_SYSTEM,
    payload: layout.payload,
    repairNames: {},
    read: raw => readFlywheelComplianceOutput(raw),
  }, request.model, signal, cost)
  if (!answered.ok) return { kind: 'failed', failure: answered.failure, cost }
  const { score, analysis, quotes } = answered.judged
  const unjudged = { dimension: 'skill_compliance' as const, score: null, evidence: [] }
  if (score === 'not_applicable') return { kind: 'judged', judged: { dimension: { ...unjudged, rationale: analysis }, inDoubt: false }, cost }
  if (score === 'unknown') return { kind: 'judged', judged: { dimension: { ...unjudged, rationale: analysis }, inDoubt: true }, cost }
  const shown = quotes.filter(quote => isFlywheelReviewQuoteShown(quote, layout.shownText))
  // A score that rests on text the turn does not hold could make a turn `bad` on nothing.
  if (shown.length < quotes.length) return { kind: 'judged', judged: { dimension: { ...unjudged, rationale: `${analysis} ${FLYWHEEL_REVIEW_QUOTE_NOT_SHOWN}`, evidence: shown }, inDoubt: true }, cost }
  return { kind: 'judged', judged: { dimension: { dimension: 'skill_compliance', score, rationale: analysis, evidence: quotes }, inDoubt: false }, cost }
}

async function judgeNextTurn(calls: FlywheelReviewCalls, request: FlywheelJudgeReviewRequest, signal: AbortSignal): Promise<FlywheelReviewCall<Exclude<FlywheelNextTurnSignal, 'absent'>>> {
  const { material } = request
  if (material.nextQuestion === undefined) return { kind: 'skipped' }
  const cost: FlywheelJudgingCost = { modelCalls: 0, usedTokens: 0, rawOutputs: [] }
  const answered = await callFlywheelJudgeValidated(calls, {
    system: FLYWHEEL_REVIEW_NEXT_TURN_SYSTEM,
    repairSystem: FLYWHEEL_REVIEW_NEXT_TURN_REPAIR_SYSTEM,
    payload: layOutFlywheelNextTurn(material, material.nextQuestion, calls.judgeConfig),
    repairNames: {},
    read: raw => readFlywheelNextTurnOutput(raw),
  }, request.model, signal, cost)
  return answered.ok ? { kind: 'judged', judged: answered.judged, cost } : { kind: 'failed', failure: answered.failure, cost }
}

/** @returns the failure that ends the review: the caller's abort first, then one another try can get past, then a model no provider answers for; undefined when each failure is of one call's own output or request. */
function endingFailureOf(reviewCalls: readonly FlywheelReviewCall<unknown>[]): FlywheelJudgeCallFailure | undefined {
  const failures = reviewCalls.flatMap(reviewCall => reviewCall.kind === 'failed' ? [reviewCall.failure] : [])
  return failures.find(failure => failure.code === 'aborted') ?? failures.find(failure => failure.retryable) ?? failures.find(failure => failure.code === 'model_unavailable')
}

async function judgeQuality(calls: FlywheelReviewCalls, request: FlywheelJudgeReviewRequest, evaluation: FlywheelStoredEvaluation | undefined, signal: AbortSignal): Promise<{ ok: true; judging: FlywheelReviewJudging } | { ok: false; failure: FlywheelJudgeFailure }> {
  const { material, model } = request
  const cost: FlywheelJudgingCost = { modelCalls: 0, usedTokens: 0, rawOutputs: [] }
  let first: FlywheelFirstJudgment
  if (evaluation === undefined) {
    const { capabilities, profile } = request
    const scored = await calls.evaluateTurn({ material, capabilities, ...profile === undefined ? {} : { profile }, model }, signal)
    if (!scored.ok) return scored
    addCost(cost, scored.judging)
    const made = scored.judging.evaluation
    first = firstJudgmentOf(made, made.attributions.map(attribution => attribution.category), made, false)
  } else {
    first = firstJudgmentOf(evaluation, evaluation.attributions, evaluation.evidence?.evaluation, true)
  }

  const [compliance, nextTurn] = await Promise.all([judgeCompliance(calls, request, signal), judgeNextTurn(calls, request, signal)])
  if (compliance.kind !== 'skipped') addCost(cost, compliance.cost)
  if (nextTurn.kind !== 'skipped') addCost(cost, nextTurn.cost)
  const ending = endingFailureOf([compliance, nextTurn])
  if (ending !== undefined) return { ok: false, failure: { ...ending, ...cost } }
  for (const [name, reviewCall] of [['skill-rule', compliance], ['next-message', nextTurn]] as const) {
    if (reviewCall.kind === 'failed') calls.logger.warn(`lyteboat flywheel judge: the review's ${name} call failed (${reviewCall.failure.code}); its judgment is left out`)
  }

  const complianceDimension: FlywheelReviewDimension | undefined = compliance.kind === 'skipped'
    ? undefined
    : compliance.kind === 'judged' ? compliance.judged.dimension : { dimension: 'skill_compliance', score: null, rationale: FLYWHEEL_REVIEW_COMPLIANCE_FAILED, evidence: [] }
  const complianceScore = complianceDimension?.score ?? undefined
  const dimensionScores = { ...first.dimensionScores, ...complianceScore === undefined ? {} : { skill_compliance: complianceScore } }
  const nextTurnSignal: FlywheelNextTurnSignal = nextTurn.kind === 'judged' ? nextTurn.judged : 'absent'
  const inDoubt = compliance.kind === 'failed' || nextTurn.kind === 'failed' || (compliance.kind === 'judged' && compliance.judged.inDoubt)
  const verdict = flywheelReviewVerdictOf(dimensionScores, { boundary: first.boundary, hasAttributions: first.attributions.length > 0, inDoubt, nextTurnSignal })
  const failureCategory = flywheelReviewCategoryOf(verdict, first.attributions, complianceScore)
  const review: FlywheelTurnReview = {
    route: 'quality',
    verdict,
    score: flywheelTotalScoreOf(dimensionScores),
    dimensions: [...first.dimensions, ...complianceDimension === undefined ? [] : [complianceDimension]],
    ...failureCategory === undefined ? {} : { failureCategory },
    summary: nextTurn.kind === 'failed' ? `${first.summary} ${FLYWHEEL_REVIEW_NEXT_TURN_FAILED}` : first.summary,
    nextTurnSignal,
    reusedEvaluation: first.reused,
  }
  const stamp = { model: cost.modelCalls > 0 ? `${model.provider}/${model.model}` : FLYWHEEL_REVIEW_NO_MODEL, rubricVersion: FLYWHEEL_RUBRIC_VERSION, promptVersion: FLYWHEEL_REVIEW_PROMPT_VERSION }
  return { ok: true, judging: { review, stamp, ...cost } }
}

/**
 * @param calls - what the service lends: the model route, the settings, the log, and automatic scoring for a turn without a stored evaluation.
 * @param request - the turn's material, the skill's text, the stored evaluation, and the model.
 * @param signal - aborts the model calls.
 * @returns the judging, or why there is none; it never throws for a model's failure.
 * @throws for a turn its user cancelled, which is never judged.
 */
export async function judgeFlywheelReview(calls: FlywheelReviewCalls, request: FlywheelJudgeReviewRequest, signal: AbortSignal): Promise<FlywheelJudgeReviewOutcome> {
  const { material } = request
  if (material.outcome === 'aborted') {
    throw new Error(`lyteboat flywheel judge: session ${material.sessionId} turn ${String(material.turn)} was cancelled by its user; a cancelled turn is not reviewed`)
  }
  const evaluation = request.evaluation?.stamp.rubricVersion === FLYWHEEL_RUBRIC_VERSION ? request.evaluation : undefined
  switch (flywheelReviewRouteOf(material)) {
    case 'run_error': return judgedWithoutModel(flywheelRunErrorReviewOf(material))
    case 'rejection': return judgedWithoutModel(flywheelRejectionReviewOf(evaluation, request.profile))
    case 'quality': return judgeQuality(calls, request, reusableEvaluationOf(evaluation), signal)
  }
}
