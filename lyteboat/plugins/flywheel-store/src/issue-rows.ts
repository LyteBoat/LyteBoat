/**
 * A review turn's row, which is an issue's row once its verdict is not
 * `good`: its id, how a turn waiting for its judgment and a judgment are
 * written, and how the row reads back.
 * @module @lyteboat/flywheel-store/issue-rows
 */

import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  FLYWHEEL_CONFIRM_STATES,
  FLYWHEEL_FAILURE_CATEGORIES,
  FLYWHEEL_ISSUE_STATUSES,
  FLYWHEEL_REVIEW_JUDGE_STATUSES,
  FLYWHEEL_VERDICTS,
  flywheelCaseDraftStateSchema,
  flywheelJudgeStampSchema,
  flywheelTurnReviewSchema,
} from '@lyteboat/contracts/flywheel'
import type { FlywheelDimension, FlywheelIssue, FlywheelReviewJudging, FlywheelTurnRef } from '@lyteboat/contracts/flywheel'
import type { FlywheelIssuesTable } from './flywheel-tables.ts'

/** One turn a deep review is created with. */
export interface FlywheelReviewTurnSeed {
  sessionId: string
  turn: number
  /** When the turn started (epoch ms). */
  askedAt: number
  userId?: string
  /** The head of the question. */
  questionExcerpt?: string
  /** The skill active when the turn ended, when its automatic evaluation says so. */
  skill?: string
}

const judgeStatusSchema = z.enum(FLYWHEEL_REVIEW_JUDGE_STATUSES)
const verdictSchema = z.enum(FLYWHEEL_VERDICTS)
const categorySchema = z.enum(FLYWHEEL_FAILURE_CATEGORIES)
const confirmStateSchema = z.enum(FLYWHEEL_CONFIRM_STATES)
const statusSchema = z.enum(FLYWHEEL_ISSUE_STATUSES)

/** What `judgment` keeps: the conclusion, what made it, and each model call's raw output. */
const judgmentSchema = z.object({ review: flywheelTurnReviewSchema, stamp: flywheelJudgeStampSchema, rawOutputs: z.array(z.string()) })

/**
 * @param reviewId - a deep review.
 * @param turn - one of its turns.
 * @returns the id of that turn's row; the same whenever the turn is judged.
 */
export function flywheelIssueId(reviewId: string, turn: Pick<FlywheelTurnRef, 'sessionId' | 'turn'>): string {
  return createHash('sha256').update(JSON.stringify([reviewId, turn.sessionId, turn.turn])).digest('hex').slice(0, 32)
}

/**
 * @param review - the review's id and agent.
 * @param seed - one of its turns.
 * @param now - the time.
 * @returns the row of the turn while it waits for its judgment.
 */
export function pendingFlywheelIssueRow(review: { id: string; agentId: string }, seed: FlywheelReviewTurnSeed, now: number): FlywheelIssuesTable {
  return {
    id: flywheelIssueId(review.id, seed),
    review_id: review.id,
    agent_id: review.agentId,
    session_id: seed.sessionId,
    turn: seed.turn,
    user_id: seed.userId ?? null,
    asked_at: seed.askedAt,
    question_excerpt: seed.questionExcerpt ?? null,
    skill: seed.skill ?? null,
    judge_status: 'pending',
    judge_error_code: null,
    judge_error: null,
    verdict: null,
    score_task_resolution: null,
    score_groundedness: null,
    score_skill_match: null,
    score_skill_compliance: null,
    score: null,
    judgment: null,
    next_turn_signal: null,
    failure_category: null,
    category_override: null,
    confirm_state: 'pending',
    confirmed_by: null,
    root_cause: null,
    status: 'open',
    case_id: null,
    case_draft: null,
    fix_version: null,
    model_calls: 0,
    used_tokens: 0,
    judged_at: null,
    confirmed_at: null,
    converted_at: null,
    fixed_at: null,
    verified_at: null,
    updated_at: now,
  }
}

/**
 * @param judging - a deep review's judging of one turn.
 * @param now - when it is stored.
 * @returns the columns a judged turn's row takes; what a person decided about the turn is not among them.
 */
export function judgedFlywheelIssueColumns(judging: FlywheelReviewJudging, now: number): Partial<FlywheelIssuesTable> {
  const { review } = judging
  const scoreOf = (dimension: FlywheelDimension): number | null => review.dimensions.find(judged => judged.dimension === dimension)?.score ?? null
  return {
    judge_status: 'done',
    judge_error_code: null,
    judge_error: null,
    verdict: review.verdict,
    score_task_resolution: scoreOf('task_resolution'),
    score_groundedness: scoreOf('groundedness'),
    score_skill_match: scoreOf('skill_match'),
    score_skill_compliance: scoreOf('skill_compliance'),
    score: review.score,
    judgment: JSON.stringify({ review, stamp: judging.stamp, rawOutputs: judging.rawOutputs }),
    next_turn_signal: review.nextTurnSignal,
    failure_category: review.failureCategory ?? null,
    model_calls: judging.modelCalls,
    used_tokens: judging.usedTokens,
    judged_at: now,
    updated_at: now,
  }
}

/**
 * @param row - a review turn's row.
 * @returns the review turn.
 * @throws when a column holds what this build's schemas do not know.
 */
export function flywheelIssueOf(row: FlywheelIssuesTable): FlywheelIssue {
  const judgment = row.judgment === null ? undefined : judgmentSchema.parse(JSON.parse(row.judgment))
  return {
    id: row.id,
    reviewId: row.review_id,
    agentId: row.agent_id,
    sessionId: row.session_id,
    turn: row.turn,
    ...(row.user_id === null ? {} : { userId: row.user_id }),
    askedAt: row.asked_at,
    ...(row.question_excerpt === null ? {} : { questionExcerpt: row.question_excerpt }),
    ...(row.skill === null ? {} : { skill: row.skill }),
    judgeStatus: judgeStatusSchema.parse(row.judge_status),
    ...(row.judge_error_code === null ? {} : { judgeError: { code: row.judge_error_code, message: row.judge_error ?? '' } }),
    ...(judgment === undefined ? {} : { review: judgment.review, stamp: judgment.stamp }),
    ...(row.verdict === null ? {} : { verdict: verdictSchema.parse(row.verdict) }),
    ...(row.score === null ? {} : { score: row.score }),
    ...(row.failure_category === null ? {} : { failureCategory: categorySchema.parse(row.failure_category) }),
    confirmState: confirmStateSchema.parse(row.confirm_state),
    ...(row.confirmed_by === null ? {} : { confirmedBy: row.confirmed_by }),
    ...(row.category_override === null ? {} : { categoryOverride: categorySchema.parse(row.category_override) }),
    ...(row.root_cause === null ? {} : { rootCause: row.root_cause }),
    status: statusSchema.parse(row.status),
    ...(row.case_id === null ? {} : { caseId: row.case_id }),
    ...(row.case_draft === null ? {} : { caseDraft: flywheelCaseDraftStateSchema.parse(JSON.parse(row.case_draft)) }),
    ...(row.fix_version === null ? {} : { fixVersion: row.fix_version }),
    ...(row.judged_at === null ? {} : { judgedAt: row.judged_at }),
    ...(row.confirmed_at === null ? {} : { confirmedAt: row.confirmed_at }),
    ...(row.converted_at === null ? {} : { convertedAt: row.converted_at }),
    ...(row.fixed_at === null ? {} : { fixedAt: row.fixed_at }),
    ...(row.verified_at === null ? {} : { verifiedAt: row.verified_at }),
  }
}
