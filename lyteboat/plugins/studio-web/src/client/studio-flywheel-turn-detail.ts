/**
 * What the turn drawer computes of one turn's detail: the rows of its
 * automatic scores and of its deep review, the quotes of its transcript,
 * whether its review turn is an issue, and which actions its footer offers.
 * The dimensions' floors repeat the rubric of `@lyteboat/contracts/flywheel`,
 * which the browser cannot import (it carries schema code);
 * tests/studio-flywheel-turn-detail.spec.ts holds the two equal.
 * @module @lyteboat/studio-web/client/studio-flywheel-turn-detail
 */

import type { FlywheelDimension, FlywheelFailureCategory, FlywheelTurnItem, FlywheelTurnReview } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelIssue, StudioFlywheelTurnDetail } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_FLYWHEEL_CONFIRM_STATE_LABELS, isStudioFlywheelIssueActionAllowed, studioFlywheelShortId, studioFlywheelTimeText } from './studio-flywheel-labels.ts'
import { STUDIO_SCORING_MAX_SCORE } from './studio-flywheel-scoring.ts'
import { isStudioFlywheelReviewAwaitingConfirm } from './studio-flywheel-turn-rows.ts'
import type { StudioFlywheelTurnTarget } from './studio-flywheel-workspace.ts'
import { studioInsightScoreRatio } from './studio-insight-format.ts'

/**
 * The rubric's dimensions in the order every surface lists them: what each is
 * called, whether it judges the result or the way to it, the score at or
 * under which it fails, and whether automatic scoring judges it (it reads no
 * skill text, so it cannot judge compliance).
 */
export const STUDIO_FLYWHEEL_DIMENSIONS: readonly { key: FlywheelDimension; label: string; box: '结果' | '过程'; floor: number; automatic: boolean }[] = [
  { key: 'task_resolution', label: '任务解决', box: '结果', floor: 2, automatic: true },
  { key: 'groundedness', label: '结果忠实', box: '结果', floor: 2, automatic: true },
  { key: 'skill_match', label: '技能匹配', box: '过程', floor: 1, automatic: true },
  { key: 'skill_compliance', label: '技能遵循', box: '过程', floor: 1, automatic: false },
]

/** One dimension as the drawer draws it: a bar, the score, and the reason under them. */
export interface StudioFlywheelDimensionRow {
  key: FlywheelDimension
  label: string
  /** Set after the label in small type. */
  note?: string
  /** `4/5`, or a dash when the dimension was not judged. */
  scoreText: string
  /** How much of the bar is filled, 0 to 1. */
  ratio: number
  /** The score is at or under the dimension's floor. */
  low: boolean
  reason: string
}

type StudioFlywheelTurnEvaluation = NonNullable<StudioFlywheelTurnDetail['evaluation']>

function dimensionRowOf(dimension: typeof STUDIO_FLYWHEEL_DIMENSIONS[number], score: number | null, reason: string): StudioFlywheelDimensionRow {
  return {
    key: dimension.key,
    label: dimension.label,
    scoreText: score === null ? '—' : `${String(Math.round(score))}/${String(STUDIO_SCORING_MAX_SCORE)}`,
    ratio: studioInsightScoreRatio(score),
    low: score !== null && score <= dimension.floor,
    reason,
  }
}

/**
 * @param evaluation - a turn's automatic evaluation.
 * @returns a row per automatically judged dimension that has a score; its reason joins what the evaluation says of each capability the turn exercised, the primary one first, and is empty once the long text is gone.
 */
export function studioFlywheelAutoScoreRows(evaluation: StudioFlywheelTurnEvaluation): StudioFlywheelDimensionRow[] {
  return STUDIO_FLYWHEEL_DIMENSIONS.filter(dimension => dimension.automatic).flatMap((dimension) => {
    const score = evaluation.dimensionScores[dimension.key]
    if (score === undefined) return []
    const reasons = (evaluation.detail?.capabilities ?? []).map(capability => capability.dimensions[dimension.key]?.reason.trim() ?? '').filter(reason => reason !== '')
    return [dimensionRowOf(dimension, score, [...new Set(reasons)].join('；'))]
  })
}

/**
 * @param review - a deep review's judgment of one turn.
 * @returns a row per dimension the review judged or tried to, in the rubric's order, each noted as judging the result or the way to it. A dimension the review took over from the automatic evaluation without a rationale says so.
 */
export function studioFlywheelReviewRows(review: FlywheelTurnReview): StudioFlywheelDimensionRow[] {
  return STUDIO_FLYWHEEL_DIMENSIONS.flatMap((dimension) => {
    const judged = review.dimensions.find(entry => entry.dimension === dimension.key)
    if (judged === undefined) return []
    const reused = review.reusedEvaluation && dimension.automatic
    return [{ ...dimensionRowOf(dimension, judged.score, judged.rationale !== '' || !reused ? judged.rationale : '沿用自动评分结论'), note: dimension.box }]
  })
}

const TRANSCRIPT_ROLE_LABELS: Readonly<Record<FlywheelTurnItem['kind'], string>> = { user: '用户', assistant: '助手', skill: '技能', tool: '工具', card: '卡片' }

/**
 * @param detail - a turn's detail.
 * @returns the transcript's quotes: the items the automatic evaluation cites, each under its sequence number and who spoke; without them the question and the reply as the session log holds them; none when the log is gone too.
 */
export function studioFlywheelTranscriptQuotes(detail: StudioFlywheelTurnDetail): { key: string; who: string; text: string }[] {
  const cited = detail.evaluation?.detail?.evidence ?? []
  // Two items of a turn can share a sequence number, so the position joins the key.
  if (cited.length > 0) return cited.map((item, index) => ({ key: `${String(item.seq)}-${String(index)}`, who: `#${String(item.seq)} ${TRANSCRIPT_ROLE_LABELS[item.role]}`, text: item.excerpt }))
  return [
    ...detail.question === null ? [] : [{ key: 'question', who: TRANSCRIPT_ROLE_LABELS.user, text: detail.question }],
    ...detail.reply === null ? [] : [{ key: 'reply', who: TRANSCRIPT_ROLE_LABELS.assistant, text: detail.reply }],
  ]
}

/**
 * @param target - the turn the drawer shows.
 * @param evaluated - whether the automatic evaluation judged the turn.
 * @param issue - the review turn shown with it; null when there is none or the reader may not see it.
 * @returns the line under the drawer's title: the session and the turn's number for a turn the automatic evaluation judged, unless it was opened as a review's turn; then, and for a turn only a review judged, when it was asked and its skill; null while there is neither.
 */
export function studioFlywheelTurnSubtitle(target: StudioFlywheelTurnTarget, evaluated: boolean, issue: StudioFlywheelIssue | null): string | null {
  if (evaluated && target.reviewTurn !== true) return `${studioFlywheelShortId(target.sessionId)} · 第 ${String(target.turn)} 轮`
  if (issue === null) return null
  return [studioFlywheelTimeText(issue.askedAt), issue.skill ?? ''].filter(part => part !== '').join(' · ')
}

/** The category a review turn stands under: a person's correction over the review's own. */
export function studioFlywheelIssueCategory(issue: StudioFlywheelIssue): FlywheelFailureCategory | undefined {
  return issue.categoryOverride ?? issue.review?.failureCategory ?? issue.failureCategory
}

/**
 * Whether a review turn is an issue, so the drawer shows its 问题 section: a
 * person or a fix moved it past `open`, or it is still open with a verdict
 * that is not `good`.
 */
export function isStudioFlywheelTurnAnIssue(issue: StudioFlywheelIssue): boolean {
  return issue.status !== 'open' || (issue.verdict !== undefined && issue.verdict !== 'good')
}

/** Who decided about a review turn and when, after the decision's name; empty while nobody has. */
export function studioFlywheelIssueDecisionText(issue: StudioFlywheelIssue): string {
  if (issue.confirmState === 'pending') return ''
  return [STUDIO_FLYWHEEL_CONFIRM_STATE_LABELS[issue.confirmState], issue.confirmedBy ?? '', issue.confirmedAt === undefined ? '' : studioFlywheelTimeText(issue.confirmedAt)].filter(part => part !== '').join(' · ')
}

/**
 * What the drawer's footer offers beside 「在会话中查看」: rejecting or
 * confirming a judged turn that waits for a person, taking either decision
 * back, turning a confirmed or recurred issue into an eval case, or starting
 * a deep review of a turn no review judged.
 */
type StudioFlywheelTurnAction = 'reject' | 'confirm' | 'unreject' | 'unconfirm' | 'case' | 'review'

/**
 * @param detail - a turn's detail.
 * @param editable - whether the user may see reviews and issues, and write.
 * @returns the footer's actions, the secondary ones first; none for a viewer, for a turn a review is judging right now, and for a turn that was never scored.
 */
export function studioFlywheelTurnActions({ evaluation, issue }: Pick<StudioFlywheelTurnDetail, 'evaluation' | 'issue'>, editable: boolean): StudioFlywheelTurnAction[] {
  if (!editable) return []
  if (issue === null || issue.verdict === undefined) return evaluation !== null && issue?.judgeStatus !== 'pending' ? ['review'] : []
  if (isStudioFlywheelReviewAwaitingConfirm({ verdict: issue.verdict, confirmState: issue.confirmState })) return ['reject', 'confirm']
  if (issue.confirmState === 'rejected') return ['unreject']
  // An issue gets one eval case: a recurred one that has its case goes on to its fix, not to a second case.
  if (!isStudioFlywheelIssueActionAllowed('convert', issue.status) || issue.caseId !== undefined) return []
  return issue.status === 'confirmed' ? ['unconfirm', 'case'] : ['case']
}
