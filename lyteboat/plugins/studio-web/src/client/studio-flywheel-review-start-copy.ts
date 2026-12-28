/**
 * What 对话明细 and the turn drawer tell the user when starting a deep review
 * of picked turns is refused, by the refusal's code.
 * @module @lyteboat/studio-web/client/studio-flywheel-review-start-copy
 */

import type { StudioErrorCode } from '@lyteboat/contracts/studio'
import { studioFlywheelWriteErrorText } from './studio-flywheel-run-progress.ts'

/** The title of the alert a refused start shows. */
export const STUDIO_FLYWHEEL_REVIEW_START_FAILED_TITLE = '发起深度评审失败'

/**
 * @param code - why the start was refused.
 * @param message - the error's own message.
 * @param reason - which precondition failed, as `studioErrorReason` reads it.
 * @returns what the alert says: a `conflict` means a person already confirmed or rejected every picked turn's latest review, so none is left to review.
 */
export function studioFlywheelReviewStartErrorText(code: StudioErrorCode | 'unreachable' | undefined, message: string, reason?: string): string {
  return code === 'conflict' ? '选中的轮次都已经确认或驳回过，没有需要评审的轮次' : studioFlywheelWriteErrorText(code, message, reason)
}
