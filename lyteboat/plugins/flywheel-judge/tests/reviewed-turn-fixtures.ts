/**
 * What the deep review's tests share: the stored automatic evaluation of the
 * room-booking turn, the skill's text, the JSON a scripted model answers the
 * review's two calls with, and a script that answers each request by which
 * call it is.
 */
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { FLYWHEEL_RUBRIC_VERSION } from '@lyteboat/contracts/flywheel'
import type { FlywheelStoredEvaluation, FlywheelTurnEvaluation } from '@lyteboat/contracts/flywheel'
import { textResponse } from '@lyteboat/testkit'
import {
  FLYWHEEL_REVIEW_COMPLIANCE_REPAIR_SYSTEM, FLYWHEEL_REVIEW_COMPLIANCE_SYSTEM, FLYWHEEL_REVIEW_NEXT_TURN_REPAIR_SYSTEM, FLYWHEEL_REVIEW_NEXT_TURN_SYSTEM,
} from '../src/review-prompt.ts'
import { ANSWER, ROOM_BOOKING } from './judged-turn-fixtures.ts'

export const SKILL_TEXT = '# 会议室预订\n1. 先确认日期和时段。\n2. 调用 book_room 预订。\n3. 预订成功后告知会议室编号。\n禁止：没有调用 book_room 就说已预订。'

export const EVALUATION_SUMMARY = '按要求订好了会议室。'

/**
 * @param overrides - the stored columns that differ from a good in-scope turn scored 5, 5, 4.
 * @param detail - what differs in the long text; `null` for an evaluation whose long text was purged.
 * @returns the room-booking turn's stored automatic evaluation.
 */
export function storedEvaluation(overrides: Partial<FlywheelStoredEvaluation> = {}, detail: Partial<FlywheelTurnEvaluation> | null = {}): FlywheelStoredEvaluation {
  const dimensionScores = overrides.dimensionScores ?? { task_resolution: 5, groundedness: 5, skill_match: 4 }
  const evaluation: FlywheelTurnEvaluation = {
    boundary: overrides.boundary ?? 'in_scope',
    summary: EVALUATION_SUMMARY,
    capabilities: [{
      capability: ROOM_BOOKING,
      dimensions: {
        task_resolution: { score: dimensionScores.task_resolution ?? null, reason: '订到了要的时段', evidence: [13] },
        groundedness: { score: dimensionScores.groundedness ?? null, reason: '编号与工具返回一致', evidence: [12] },
        skill_match: { score: dimensionScores.skill_match ?? null, reason: '按预订流程处理', evidence: [13] },
      },
    }],
    dimensionScores,
    score: 4.82,
    verdict: 'good',
    verification: 'light_only',
    attributions: [],
    evidence: [
      { seq: 12, role: 'tool', excerpt: 'book_room({"day":"tomorrow","slot":"14:00"}) → {"room":3,"status":"booked"}' },
      { seq: 13, role: 'assistant', excerpt: ANSWER },
    ],
    ...detail,
  }
  return {
    agentId: 'helpdesk',
    sessionId: 'session-1',
    turn: 3,
    evaluationId: 'evaluation-1',
    day: '2026-03-10',
    askedAt: 1_000,
    outcome: 'completed',
    firstTurn: false,
    dimensionScores,
    score: 4.82,
    verdict: 'good',
    boundary: 'in_scope',
    verification: 'light_only',
    attributions: [],
    contextLost: false,
    stamp: { model: 'mock/judge-1', rubricVersion: FLYWHEEL_RUBRIC_VERSION, promptVersion: '1' },
    revision: 1,
    evaluatedAt: 3_000,
    ...detail === null ? {} : { evidence: { questionExcerpt: '帮我订明天下午的会议室', evaluation, rawOutputs: ['{}'], cuts: [] } },
    ...overrides,
  }
}

/**
 * @param score - a whole number, or `unknown`, or `not_applicable`.
 * @param quotes - the text the score rests on.
 * @returns a scripted answer of the skill-rule call, as text.
 */
export function complianceOutput(score: number | string, quotes: string[] = []): string {
  return JSON.stringify({ skill_compliance: { analysis: '对照技能原文逐步核对', score, quotes } })
}

/** @returns a scripted answer of the next-message call, as text. */
export function nextTurnOutput(signal: string): string {
  return JSON.stringify({ next_turn_signal: signal })
}

/** One scripted answer: the model's text, or a function that fails as the provider would. */
type ScriptedAnswer = string | (() => never)

/**
 * A script for a review whose skill-rule and next-message calls run side by
 * side: each request is answered from the queue of the call it belongs to,
 * told by its system text, never by its place in the order.
 * @param answers - each call's answers in order; `scoring` answers every request that is neither of the review's two calls.
 * @returns the script, with one entry per answer.
 */
export function reviewScript(answers: { scoring?: ScriptedAnswer[]; compliance?: ScriptedAnswer[]; nextTurn?: ScriptedAnswer[] }): ((options: GenerateOptions) => StreamChunk[])[] {
  const queues = { scoring: [...answers.scoring ?? []], compliance: [...answers.compliance ?? []], nextTurn: [...answers.nextTurn ?? []] }
  const callOf = (system: string | undefined): keyof typeof queues => {
    if (system === FLYWHEEL_REVIEW_COMPLIANCE_SYSTEM || system === FLYWHEEL_REVIEW_COMPLIANCE_REPAIR_SYSTEM) return 'compliance'
    if (system === FLYWHEEL_REVIEW_NEXT_TURN_SYSTEM || system === FLYWHEEL_REVIEW_NEXT_TURN_REPAIR_SYSTEM) return 'nextTurn'
    return 'scoring'
  }
  const answer = (options: GenerateOptions): StreamChunk[] => {
    const call = callOf(options.system)
    const next = queues[call].shift()
    if (next === undefined) throw new Error(`no scripted answer is left for the ${call} call`)
    return typeof next === 'string' ? textResponse(next) : next()
  }
  return Array.from({ length: queues.scoring.length + queues.compliance.length + queues.nextTurn.length }, () => answer)
}
