/**
 * @lyteboat/flywheel-judge — the `flywheelJudge` service: it scores one ended
 * turn against the rubric of `@lyteboat/contracts/flywheel`. It builds the
 * prompt from the turn's material, calls the model through `ctx.llm`,
 * validates what comes back, and derives the scores and the verdict. It reads
 * no database and writes nothing: a judging is returned to its caller, with
 * what it cost and what a later reader needs to check it.
 *
 * One judging is one to four model calls: the scoring call, a repair round
 * when its output fails validation, and, when the model says a groundedness
 * score needs a tool result it was shown only in part, a verification call
 * that reads that result at a larger limit, with a repair round of its own. A
 * model's failure is returned as data. A verification that fails in a way
 * another try can get past fails the judging as retryable; one that fails for
 * good leaves groundedness unjudged, which makes the turn `uncertain`.
 *
 * It also writes an agent's daily report from the day's statistics and the
 * turns the report may quote, judges one turn again for a deep review, and
 * drafts the eval case of an issue, all under the same rules: one model,
 * nothing read or written, a failure returned as data.
 * @module @lyteboat/flywheel-judge
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm'
import { FLYWHEEL_AUTO_DIMENSIONS, FLYWHEEL_RUBRIC_VERSION } from '@lyteboat/contracts/flywheel'
import type {
  FlywheelAgentProfile, FlywheelCapabilityScores, FlywheelJudgeCaseDraftOutcome, FlywheelJudgeCaseDraftRequest, FlywheelJudgeOutcome, FlywheelJudgeReportOutcome,
  FlywheelJudgeReportRequest, FlywheelJudgeReviewOutcome, FlywheelJudgeReviewRequest, FlywheelJudgeTurnRequest, FlywheelTurnEvaluation, FlywheelTurnJudging, FlywheelTurnMaterial,
} from '@lyteboat/contracts/flywheel'
import { readFlywheelAgentProfile } from './agent-profile.ts'
import { draftFlywheelEvalCase } from './case-draft-judging.ts'
import { flywheelJudgeConfigSchema, type FlywheelJudgeConfig } from './flywheel-judge-config.ts'
import { callFlywheelJudgeModel } from './judge-model-call.ts'
import { readFlywheelTurnOutput, readFlywheelVerificationOutput } from './judge-output.ts'
import type { FlywheelJudgedTurn } from './judge-output.ts'
import {
  FLYWHEEL_JUDGE_NO_DETAIL_REQUEST, FLYWHEEL_JUDGE_PROMPT_VERSION, FLYWHEEL_JUDGE_TURN_REPAIR_SYSTEM, FLYWHEEL_JUDGE_VERIFICATION_REPAIR_SYSTEM,
  FLYWHEEL_JUDGE_VERIFICATION_SYSTEM, flywheelCapabilityDirectory, flywheelProfileSection, flywheelTurnSystemPrompt,
} from './judge-prompt.ts'
import { readFlywheelReportCitations } from './report-citations.ts'
import { layOutFlywheelDailyReport } from './report-layout.ts'
import { FLYWHEEL_REPORT_CUT_OFF_NOTICE, FLYWHEEL_REPORT_PROMPT_VERSION, FLYWHEEL_REPORT_SYSTEM, flywheelReportWithoutTurns } from './report-prompt.ts'
import { judgeFlywheelReview } from './review-judging.ts'
import { flywheelItemExcerpt, flywheelVerifiableToolsOf, layOutFlywheelTurn, layOutFlywheelVerification } from './turn-layout.ts'
import type { FlywheelTurnLayout } from './turn-layout.ts'
import { flywheelDimensionScoresOf, flywheelTotalScoreOf, flywheelVerdictOf } from './turn-scoring.ts'
import { judgeFlywheelTurnWithoutModel } from './turn-without-model.ts'
import { FLYWHEEL_JUDGE_FAILURE_MESSAGE_MAX_CHARS, callFlywheelJudgeValidated } from './validated-model-call.ts'
import type { FlywheelJudgeCallFailure, FlywheelJudgeCalls, FlywheelJudgingCost } from './validated-model-call.ts'

export type { FlywheelJudgeConfig } from './flywheel-judge-config.ts'

/** The `flywheelJudge` service. */
export interface FlywheelJudge {
  /**
   * Judge one turn for automatic scoring. A turn that errored, or left
   * neither text nor a card, scores 0 without a model call; a turn the
   * admission turned away always goes to the model.
   * @param request - the turn's material, the agent's capabilities and diagnosis file, and the model.
   * @param signal - aborts the model calls.
   * @returns the judging, or why there is none; it never throws for a model's failure.
   */
  evaluateTurn(request: FlywheelJudgeTurnRequest, signal: AbortSignal): Promise<FlywheelJudgeOutcome>
  /**
   * Write one agent's report of one day, in Markdown, from the day's
   * statistics and sample turns. The text quotes a sample by its mark in
   * square brackets (`[Q3]`); a mark the material does not hold is taken out
   * of the text. A day whose material holds no judged turn gets a report that
   * says so, without a model call.
   * @param request - the day's material and the model.
   * @param signal - aborts the model call.
   * @returns the report and the marks it cites, or why there is none; it never throws for a model's failure.
   */
  writeDailyReport(request: FlywheelJudgeReportRequest, signal: AbortSignal): Promise<FlywheelJudgeReportOutcome>
  /**
   * Judge one turn again for a deep review: on the question and the answer
   * alone, which is the turn's stored automatic evaluation when the request
   * carries one, against the active skill's own text, and by the user's next
   * message.
   * @param request - the turn's material read with the next question, the skill's text, the stored evaluation, and the model.
   * @param signal - aborts the model calls.
   * @returns the judging, or why there is none; it never throws for a model's failure.
   */
  reviewTurn(request: FlywheelJudgeReviewRequest, signal: AbortSignal): Promise<FlywheelJudgeReviewOutcome>
  /**
   * Draft the eval case of one issue: the questions that reproduce the
   * problem and what the target turn must show. The draft holds no context
   * value and names only skills and tools the request lists.
   * @param request - the issue, its turn's material, the agent's skill and tool names, and the model.
   * @param signal - aborts the model calls.
   * @returns the draft with what it cost, or why there is none; it never throws for a model's failure.
   */
  draftEvalCase(request: FlywheelJudgeCaseDraftRequest, signal: AbortSignal): Promise<FlywheelJudgeCaseDraftOutcome>
  /**
   * @param agentDir - an agent's directory.
   * @returns its diagnosis file, or undefined when it has none.
   * @throws when the file does not parse or fails its schema.
   */
  readAgentProfile(agentDir: string): FlywheelAgentProfile | undefined
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelJudge: FlywheelJudge
  }
}

/** The most characters of a verification error. */
const VERIFICATION_ERROR_MAX_CHARS = 300

/** How the verification step ended: with the capabilities' final scores, or with a failure that ends the judging (the caller's abort, or one worth another try). */
type FlywheelVerificationOutcome =
  | {
    kind: 'done'
    capabilities: FlywheelCapabilityScores[]
    attributions: FlywheelTurnEvaluation['attributions']
    verification: FlywheelTurnEvaluation['verification']
    verificationError?: string
    /** What was cut from the tool results the verification call read. */
    cuts: FlywheelTurnJudging['cuts']
  }
  | { kind: 'failed'; failure: FlywheelJudgeCallFailure }

function handoffOf(material: FlywheelTurnMaterial, profile: FlywheelAgentProfile | undefined): string | undefined {
  if (material.outcome !== 'rejected') return undefined
  return profile?.handoffs?.find(handoff => handoff.keywords.some(keyword => material.answer.includes(keyword)))?.key
}

function evidenceOf(material: FlywheelTurnMaterial, capabilities: readonly FlywheelCapabilityScores[], excerptMaxChars: number): FlywheelTurnEvaluation['evidence'] {
  const cited = new Set(capabilities.flatMap(capability => Object.values(capability.dimensions).flatMap(dimension => dimension.evidence)))
  return material.items
    .filter(item => cited.has(item.seq))
    .map(item => ({ seq: item.seq, role: item.kind, excerpt: flywheelItemExcerpt(item, excerptMaxChars) }))
}

/** Host service: one judging per call, from the material it is handed. */
export default class FlywheelJudgeService extends Service implements FlywheelJudge {
  static inject = ['llm']
  // The loader applies a class plugin's static Config, not the module's.
  static Config = flywheelJudgeConfigSchema

  constructor(ctx: Context, private readonly judgeConfig: FlywheelJudgeConfig) {
    super(ctx, 'flywheelJudge')
  }

  /** What a judging borrows of the service. */
  private get calls(): FlywheelJudgeCalls {
    return { llm: this.ctx.llm, judgeConfig: this.judgeConfig, logger: this.ctx.logger }
  }

  reviewTurn(request: FlywheelJudgeReviewRequest, signal: AbortSignal): Promise<FlywheelJudgeReviewOutcome> {
    return judgeFlywheelReview({ ...this.calls, evaluateTurn: (turnRequest, turnSignal) => this.evaluateTurn(turnRequest, turnSignal) }, request, signal)
  }

  draftEvalCase(request: FlywheelJudgeCaseDraftRequest, signal: AbortSignal): Promise<FlywheelJudgeCaseDraftOutcome> {
    return draftFlywheelEvalCase(this.calls, request, signal)
  }

  readAgentProfile(agentDir: string): FlywheelAgentProfile | undefined {
    return readFlywheelAgentProfile(agentDir)
  }

  async evaluateTurn(request: FlywheelJudgeTurnRequest, signal: AbortSignal): Promise<FlywheelJudgeOutcome> {
    const { material, model } = request
    if (material.outcome === 'aborted') {
      throw new Error(`lyteboat flywheel judge: session ${material.sessionId} turn ${material.turn} was cancelled by its user; a cancelled turn is not judged`)
    }
    const withoutModel = judgeFlywheelTurnWithoutModel(material, this.judgeConfig.evidenceExcerptMaxChars)
    if (withoutModel !== undefined) return { ok: true, judging: withoutModel }

    const cost: FlywheelJudgingCost = { modelCalls: 0, usedTokens: 0, rawOutputs: [] }
    const profileSection = flywheelProfileSection(request.profile, this.judgeConfig.profileMaxChars)
    const directory = flywheelCapabilityDirectory(request.capabilities, this.judgeConfig.directoryMaxChars)
    const layout = layOutFlywheelTurn(material, this.judgeConfig)
    const cuts = [...profileSection.cuts, ...directory.cuts, ...layout.cuts]
    const capabilityNames = new Set(request.capabilities.filter(capability => capability.kind === 'built' && capability.enabled).map(capability => capability.name))
    const itemSeqs = new Set(layout.payload.turn.items.map(item => item.seq))
    const callIds = new Set(flywheelVerifiableToolsOf(material).keys())
    const scored = await callFlywheelJudgeValidated<FlywheelJudgedTurn>(this.calls, {
      system: flywheelTurnSystemPrompt(profileSection.text, directory.text),
      repairSystem: FLYWHEEL_JUDGE_TURN_REPAIR_SYSTEM,
      payload: { known_demands: directory.knownDemands, ...layout.payload },
      repairNames: { capability_names: [...capabilityNames], valid_evidence_seqs: [...itemSeqs], valid_call_ids: [...callIds] },
      read: (raw, lastRound) => readFlywheelTurnOutput(raw, { capabilityNames, itemSeqs, callIds, dropUnknown: lastRound }),
    }, model, signal, cost)
    if (!scored.ok) return { ok: false, failure: { ...scored.failure, ...cost } }

    const verified = await this.verifyGroundedness(request, layout, scored.judged, signal, cost)
    if (verified.kind === 'failed') return { ok: false, failure: { ...verified.failure, ...cost } }
    cuts.push(...verified.cuts)
    const { judged } = scored
    const dimensionScores = flywheelDimensionScoresOf(verified.capabilities, FLYWHEEL_AUTO_DIMENSIONS)
    const handoff = handoffOf(material, request.profile)
    const evaluation: FlywheelTurnEvaluation = {
      boundary: judged.boundary,
      summary: judged.summary,
      capabilities: verified.capabilities,
      dimensionScores,
      score: flywheelTotalScoreOf(dimensionScores),
      verdict: flywheelVerdictOf(dimensionScores, { boundary: judged.boundary, hasAttributions: verified.attributions.length > 0, requiredDimensions: FLYWHEEL_AUTO_DIMENSIONS }),
      verification: verified.verification,
      ...verified.verificationError === undefined ? {} : { verificationError: verified.verificationError },
      ...judged.contextLoss === undefined ? {} : { contextLoss: judged.contextLoss },
      ...judged.clarification === undefined ? {} : { clarification: judged.clarification },
      ...judged.newDemand === undefined ? {} : { newDemand: judged.newDemand },
      attributions: verified.attributions,
      ...handoff === undefined ? {} : { handoff },
      evidence: evidenceOf(material, verified.capabilities, this.judgeConfig.evidenceExcerptMaxChars),
    }
    return {
      ok: true,
      judging: {
        evaluation,
        stamp: { model: `${model.provider}/${model.model}`, rubricVersion: FLYWHEEL_RUBRIC_VERSION, promptVersion: FLYWHEEL_JUDGE_PROMPT_VERSION },
        ...cost,
        cuts,
      },
    }
  }

  async writeDailyReport(request: FlywheelJudgeReportRequest, signal: AbortSignal): Promise<FlywheelJudgeReportOutcome> {
    const { material, model } = request
    if (material.alignment.totals.evaluatedTurns === 0) {
      return { ok: true, report: { markdown: flywheelReportWithoutTurns(material.day, material.coverage), citedRefs: [], stamp: { promptVersion: FLYWHEEL_REPORT_PROMPT_VERSION }, modelCalls: 0, usedTokens: 0 } }
    }
    const layout = layOutFlywheelDailyReport(material, this.judgeConfig.reportMaterialMaxChars)
    const answer = await callFlywheelJudgeModel(this.ctx.llm, {
      model,
      system: FLYWHEEL_REPORT_SYSTEM,
      prompt: layout.text,
      maxTokens: this.judgeConfig.reportMaxOutputTokens,
      temperature: this.judgeConfig.temperature,
      ...this.judgeConfig.reasoningEffort === undefined ? {} : { reasoningEffort: this.judgeConfig.reasoningEffort },
      timeoutMs: this.judgeConfig.reportCallTimeoutMs,
      signal,
    })
    const cost = { modelCalls: 1, usedTokens: answer.usedTokens }
    if (answer.kind === 'failed') {
      return { ok: false, failure: { code: answer.code, message: answer.message.slice(0, FLYWHEEL_JUDGE_FAILURE_MESSAGE_MAX_CHARS), retryable: answer.retryable, ...cost, rawOutputs: [] } }
    }
    if (answer.text.trim() === '') {
      return { ok: false, failure: { code: 'invalid_output', message: 'the model wrote an empty report', retryable: false, ...cost, rawOutputs: [answer.text] } }
    }
    if (answer.cutOff) this.ctx.logger.warn(`lyteboat flywheel judge: the report of agent ${material.agentId} for ${material.day} stopped at the limit of ${this.judgeConfig.reportMaxOutputTokens} output tokens; it is kept and closed with a line that says so`)
    const read = readFlywheelReportCitations(answer.text.trim(), new Set(layout.shownRefs))
    // A blank line first: the text may stop inside a table or a list, which the line must not join.
    const markdown = answer.cutOff ? `${read.markdown}\n\n${FLYWHEEL_REPORT_CUT_OFF_NOTICE}` : read.markdown
    this.ctx.logger.debug(`lyteboat flywheel judge: wrote the report of agent ${material.agentId} for ${material.day}: ${layout.shownRefs.length} sample(s) shown, ${layout.droppedSamples} left out, ${read.citedRefs.length} cited`)
    return { ok: true, report: { markdown, citedRefs: read.citedRefs, stamp: { model: `${model.provider}/${model.model}`, promptVersion: FLYWHEEL_REPORT_PROMPT_VERSION }, ...cost } }
  }

  /**
   * Have a second call read the tool results the scoring call asked for, and
   * take groundedness from it. A failure of that call another try can get
   * past ends the judging, as the caller's abort does, so the job runs again;
   * any other failure leaves groundedness unjudged.
   */
  private async verifyGroundedness(
    request: FlywheelJudgeTurnRequest,
    layout: FlywheelTurnLayout,
    judged: FlywheelJudgedTurn,
    signal: AbortSignal,
    cost: FlywheelJudgingCost,
  ): Promise<FlywheelVerificationOutcome> {
    const unverified = { kind: 'done' as const, capabilities: judged.capabilities, attributions: judged.attributions }
    if (judged.needsDetail.length === 0) return { ...unverified, cuts: [], verification: 'light_only' }
    const { detailRequests } = judged
    if (detailRequests.length === 0) return { ...unverified, cuts: [], verification: 'verification_failed', verificationError: FLYWHEEL_JUDGE_NO_DETAIL_REQUEST }
    const verification = layOutFlywheelVerification(request.material, layout, { capabilities: judged.needsDetail, requests: detailRequests }, this.judgeConfig)
    const itemSeqs = new Set(verification.payload.items.map(item => item.seq))
    const checked = await callFlywheelJudgeValidated(this.calls, {
      system: FLYWHEEL_JUDGE_VERIFICATION_SYSTEM,
      repairSystem: FLYWHEEL_JUDGE_VERIFICATION_REPAIR_SYSTEM,
      payload: verification.payload,
      repairNames: { capability_names: judged.needsDetail, valid_evidence_seqs: [...itemSeqs], valid_call_ids: detailRequests.map(detailRequest => detailRequest.callId) },
      read: (raw, lastRound) => readFlywheelVerificationOutput(raw, { itemSeqs, dropUnknown: lastRound }, judged.needsDetail),
    }, request.model, signal, cost)
    if (!checked.ok) {
      if (checked.failure.code === 'aborted' || checked.failure.retryable) return { kind: 'failed', failure: checked.failure }
      this.ctx.logger.warn(`lyteboat flywheel judge: the verification call failed (${checked.failure.code}); groundedness stays unjudged`)
      const verificationError = `${checked.failure.code}: ${checked.failure.message}`.slice(0, VERIFICATION_ERROR_MAX_CHARS)
      return { ...unverified, cuts: verification.cuts, verification: 'verification_failed', verificationError }
    }
    const { groundedness, insufficientEvidence } = checked.judged
    const capabilities = judged.capabilities.map((capability) => {
      const verifiedScore = groundedness.get(capability.capability)
      return verifiedScore === undefined ? capability : { ...capability, dimensions: { ...capability.dimensions, groundedness: verifiedScore } }
    })
    const attributions = insufficientEvidence === undefined
      ? judged.attributions
      : [...judged.attributions.filter(attribution => attribution.category !== 'insufficient_evidence'), { category: 'insufficient_evidence' as const, explanation: insufficientEvidence }]
    return { kind: 'done', capabilities, attributions, cuts: verification.cuts, verification: 'verified' }
  }
}
