/**
 * What the 飞轮 page calls the values the flywheel stores: a deep review's
 * verdicts and status, a person's confirmation, an issue's status with its
 * place in the five-step progress, the failure categories, the next-turn
 * signal, the score bands, a job's kind and status; which status allows which
 * action on an issue; and how the page writes a short id, a time, a token
 * count, and a duration. The action table repeats
 * `FLYWHEEL_ISSUE_ACTION_STATUSES` of `@lyteboat/contracts/flywheel`, which
 * the browser cannot import (it carries schema code);
 * tests/studio-flywheel-labels.spec.ts holds the two equal.
 * @module @lyteboat/studio-web/client/studio-flywheel-labels
 */

import type {
  FlywheelConfirmState, FlywheelFailureCategory, FlywheelIssueAction, FlywheelIssueStatus, FlywheelJobKind, FlywheelJobStatus,
  FlywheelNextTurnSignal, FlywheelReviewStatus, FlywheelTurnQuality, FlywheelVerdict,
} from '@lyteboat/contracts/flywheel'
import { STUDIO_SCORING_VERDICT_LABELS } from './studio-flywheel-scoring.ts'

/** A review turn's verdict, or `unjudged` for one a review has not judged, could not judge, or skipped. */
type StudioFlywheelReviewVerdict = FlywheelVerdict | 'unjudged'

/** The verdicts in the order a review's counts and filters list them: the worst first. */
export const STUDIO_FLYWHEEL_REVIEW_VERDICTS: readonly StudioFlywheelReviewVerdict[] = ['bad', 'fair', 'uncertain', 'good', 'unjudged']

/** What each of {@link STUDIO_FLYWHEEL_REVIEW_VERDICTS} is called. */
export const STUDIO_FLYWHEEL_REVIEW_VERDICT_LABELS: Readonly<Record<StudioFlywheelReviewVerdict, string>> = { ...STUDIO_SCORING_VERDICT_LABELS, unjudged: '未评' }

/** What a deep review's status is called. */
export const STUDIO_FLYWHEEL_REVIEW_STATUS_LABELS: Readonly<Record<FlywheelReviewStatus, string>> = { running: '运行中', completed: '已完成', cancelled: '已取消' }

/** What a person's decision about a review turn is called, in the order the 确认 filter lists them. */
export const STUDIO_FLYWHEEL_CONFIRM_STATE_LABELS: Readonly<Record<FlywheelConfirmState, string>> = { pending: '待确认', confirmed: '已确认', rejected: '已驳回' }

/**
 * An issue's statuses in the order the 问题 tab's segments list them, each
 * with its label and how many of the progress bar's five steps it has
 * reached. A recurred issue starts over; a dismissed one has no progress.
 */
export const STUDIO_FLYWHEEL_ISSUE_STATUSES: readonly { status: FlywheelIssueStatus; label: string; step: number }[] = [
  { status: 'open', label: '待确认', step: 0 },
  { status: 'confirmed', label: '已确认', step: 1 },
  { status: 'converted', label: '已转用例', step: 2 },
  { status: 'fixed', label: '已修复', step: 3 },
  { status: 'verified', label: '已解决', step: 4 },
  { status: 'reopened', label: '已复发', step: 0 },
  { status: 'dismissed', label: '已驳回', step: 0 },
]

/** What an issue's status is called. */
export function studioFlywheelIssueStatusLabel(status: FlywheelIssueStatus): string {
  return STUDIO_FLYWHEEL_ISSUE_STATUSES.find(entry => entry.status === status)?.label ?? status
}

/** How many of the progress bar's steps an issue's status has reached, 0 to 4. */
export function studioFlywheelIssueStep(status: FlywheelIssueStatus): number {
  return STUDIO_FLYWHEEL_ISSUE_STATUSES.find(entry => entry.status === status)?.step ?? 0
}

const ISSUE_ACTION_STATUSES: Readonly<Record<FlywheelIssueAction, readonly FlywheelIssueStatus[]>> = {
  convert: ['confirmed', 'reopened'],
  fix: ['confirmed', 'converted', 'reopened'],
  recheck: ['fixed'],
  verify: ['fixed'],
  reopen: ['fixed', 'verified'],
}

/**
 * @param action - writing the eval case, marking fixed, rechecking, marking solved, or marking recurred.
 * @param status - an issue's status.
 * @returns whether the Studio accepts the action on an issue of that status; the page offers a batch action only when it holds for every selected issue.
 */
export function isStudioFlywheelIssueActionAllowed(action: FlywheelIssueAction, status: FlywheelIssueStatus): boolean {
  return ISSUE_ACTION_STATUSES[action].includes(status)
}

/** What each failure category is called. */
export const STUDIO_FLYWHEEL_CATEGORY_LABELS: Readonly<Record<FlywheelFailureCategory, string>> = {
  skill_selection: '技能选择错误',
  tool_misuse: '工具调用错误',
  tool_arguments: '工具参数错误',
  answer_quality: '回答质量差',
  constraint_violation: '业务约束违反',
  state_mismatch: '状态不符',
  admission: '拦截异常',
  loop_runaway: '循环失控',
  run_failure: '运行异常',
  ungrounded: '缺少依据',
  other: '其他',
}

/** What a turn's failure category is called; a turn without one is 未分类. */
export function studioFlywheelCategoryLabel(category: FlywheelFailureCategory | null | undefined): string {
  return category === null || category === undefined ? '未分类' : STUDIO_FLYWHEEL_CATEGORY_LABELS[category]
}

/** What the user's next message said about a reply. */
export const STUDIO_FLYWHEEL_NEXT_TURN_LABELS: Readonly<Record<FlywheelNextTurnSignal, string>> = { negative: '否定或追问', neutral: '继续对话', absent: '没有后续' }

/** What each score band of the 得分 filter is called. */
export const STUDIO_FLYWHEEL_QUALITY_LABELS: Readonly<Record<FlywheelTurnQuality, string>> = { high: '高质量', medium: '一般', low: '低分', unscored: '未评分' }

/** What each kind of job is called in the run drawer. */
export const STUDIO_FLYWHEEL_JOB_KIND_LABELS: Readonly<Record<FlywheelJobKind, string>> = { evaluate: '轮次分析', report: '日报生成', review: '深度评审', draft: '用例生成' }

/** What a job's status is called in the run drawer. */
export const STUDIO_FLYWHEEL_JOB_STATUS_LABELS: Readonly<Record<FlywheelJobStatus, string>> = { queued: '待处理', running: '运行中', done: '已完成', failed: '失败', cancelled: '已取消' }

/** The head of an id as the tables show it, `#0f3c9a1b`; a dash for none. */
export function studioFlywheelShortId(id: string | null | undefined): string {
  return id === null || id === undefined || id === '' ? '—' : `#${id.slice(0, 8)}`
}

/** A moment as `MM-DD HH:mm` in the browser's time zone; a dash for none. */
export function studioFlywheelTimeText(epochMs: number | null | undefined): string {
  if (epochMs === null || epochMs === undefined) return '—'
  const moment = new Date(epochMs)
  const twoDigits = (part: number): string => String(part).padStart(2, '0')
  return `${twoDigits(moment.getMonth() + 1)}-${twoDigits(moment.getDate())} ${twoDigits(moment.getHours())}:${twoDigits(moment.getMinutes())}`
}

/** A token count: `1.2M`, `3.4k`, or the number itself under a thousand; a dash for none. */
export function studioFlywheelTokenText(tokens: number | null | undefined): string {
  if (tokens === null || tokens === undefined) return '—'
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`
  return String(tokens)
}

/** A duration: seconds with one decimal from a second up, else whole milliseconds; a dash for none. */
export function studioFlywheelDurationText(durationMs: number | null | undefined): string {
  if (durationMs === null || durationMs === undefined) return '—'
  return durationMs >= 1000 ? `${(durationMs / 1000).toFixed(1)}s` : `${String(Math.round(durationMs))}ms`
}
