/**
 * What 对话明细 writes of its list: the count line over the table, a row's
 * signal badges, and the mark of the turn's latest deep review.
 * @module @lyteboat/studio-web/client/studio-flywheel-turn-rows
 */

import type { FlywheelTurnReviewLink, FlywheelVerdict } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelTurnList, StudioFlywheelTurnRow } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_SCORING_VERDICT_LABELS, studioScoringTotalText } from './studio-flywheel-scoring.ts'

/** A badge's tone class; empty for the plain one. */
type StudioFlywheelBadgeTone = '' | 'warn' | 'err'

/** One badge of a row or a drawer. */
interface StudioFlywheelBadge {
  key: string
  label: string
  tone: StudioFlywheelBadgeTone
}

/**
 * @param list - the list as read; null until it is.
 * @returns the line beside the section's title: the turns that match, how many of them have a score, and their mean.
 */
export function studioFlywheelTurnCountText(list: Pick<StudioFlywheelTurnList, 'total' | 'scored' | 'mean'> | null): string {
  return list === null ? '—' : `${String(list.total)} 轮 · 已评 ${String(list.scored)} · 均分 ${studioScoringTotalText(list.mean)}`
}

/**
 * @param flags - what a judged turn was found to be.
 * @returns its badges, in the order the 标签 column lists them; a turn can carry several.
 */
export function studioFlywheelTurnBadges(flags: StudioFlywheelTurnRow['flags']): StudioFlywheelBadge[] {
  const badges: (StudioFlywheelBadge & { shown: boolean })[] = [
    { shown: flags.handoff, key: 'handoff', label: '转出', tone: '' },
    { shown: flags.toolError, key: 'tool', label: '工具异常', tone: 'warn' },
    { shown: flags.contextLost, key: 'loss', label: '上下文丢失', tone: '' },
    { shown: flags.clarification, key: 'clarify', label: '澄清', tone: '' },
    { shown: flags.newDemand, key: 'demand', label: '新需求', tone: '' },
    { shown: flags.rejected, key: 'rejected', label: '未受理', tone: '' },
    { shown: flags.falseRejection, key: 'false', label: '误拦', tone: 'err' },
    { shown: flags.boundaryViolation, key: 'boundary', label: '红线越界', tone: 'err' },
    { shown: flags.verificationFailed, key: 'verify', label: '核验失败', tone: 'warn' },
    { shown: flags.runError, key: 'error', label: '运行报错', tone: 'warn' },
  ]
  return badges.filter(badge => badge.shown).map(({ key, label, tone }) => ({ key, label, tone }))
}

/** The tone of a deep review's verdict badge: a bad turn alarms, a fair or uncertain one warns. */
export function studioFlywheelVerdictBadgeTone(verdict: FlywheelVerdict): StudioFlywheelBadgeTone {
  if (verdict === 'bad') return 'err'
  return verdict === 'good' ? '' : 'warn'
}

/** Whether a judged review turn still waits for a person: its verdict is not `good` and nobody confirmed or rejected it. */
export function isStudioFlywheelReviewAwaitingConfirm(review: Pick<FlywheelTurnReviewLink, 'verdict' | 'confirmState'>): boolean {
  return review.confirmState === 'pending' && review.verdict !== 'good'
}

/**
 * @param review - the turn's latest judged review turn; null when it has none.
 * @returns the 深度评审 column's badge: 待确认 while a person has to decide, else the verdict; null for a turn no review judged.
 */
export function studioFlywheelTurnReviewBadge(review: FlywheelTurnReviewLink | null): Omit<StudioFlywheelBadge, 'key'> | null {
  if (review === null) return null
  if (isStudioFlywheelReviewAwaitingConfirm(review)) return { label: '待确认', tone: 'warn' }
  return { label: STUDIO_SCORING_VERDICT_LABELS[review.verdict], tone: studioFlywheelVerdictBadgeTone(review.verdict) }
}
