/**
 * What the 业务洞察 page tells the user when one of its two actions is
 * refused, by the refusal's code; the API's own message is English and shown
 * only for a refusal the page has no words for.
 * @module @lyteboat/studio-web/client/studio-insight-error-copy
 */

import type { StudioErrorCode } from '@lyteboat/contracts/studio'

/** Why a call failed, as `studioErrorCode` reads it. */
type StudioInsightFailureCode = StudioErrorCode | 'unreachable' | undefined

/**
 * @param code - why merging a demand was refused.
 * @param message - the error's own message.
 * @returns what the alert says.
 */
export function studioInsightMergeErrorText(code: StudioInsightFailureCode, message: string): string {
  if (code === 'not_found') return '这个新需求不存在或已合并'
  if (code === 'conflict') return '不能并入选中的目标，请换一个再试'
  return message
}

/**
 * @param code - why writing a report again was refused.
 * @param message - the error's own message.
 * @returns what the alert says; null for a `conflict`, where someone else started an attempt and the page reads the day again instead.
 */
export function studioInsightGenerateErrorText(code: StudioInsightFailureCode, message: string): string | null {
  if (code === 'conflict') return null
  if (code === 'precondition_failed') return '评分服务没有运行'
  return message
}
