/**
 * What the 飞轮 page's reviews, issues and case drawer tell the user when a
 * write is refused, by the refusal's code; the API's own message is English
 * and shown only for a refusal the page has no words for.
 * @module @lyteboat/studio-web/client/studio-flywheel-refusal-copy
 */

import type { StudioErrorCode } from '@lyteboat/contracts/studio'

/** The writes whose `conflict` the page has words for. */
type StudioFlywheelRefusedWrite = 'review' | 'recheck' | 'issues' | 'reviewCancel' | 'reviewDelete'

const CONFLICT_TEXTS: Readonly<Record<StudioFlywheelRefusedWrite, string>> = {
  review: '没有可评审的轮次：命中的轮次都已有人工结论',
  recheck: '没有可复检的轮次：修复之后还没有新对话，或问题的状态已经变了',
  issues: '选中的问题状态已经变了，刷新后再试',
  reviewCancel: '这次评审已经结束',
  reviewDelete: '评审还在运行，先取消再删除',
}

/**
 * @param write - the write that was refused.
 * @param code - why, as `studioErrorCode` reads it.
 * @param message - the error's own message.
 * @returns what the alert says.
 */
export function studioFlywheelRefusalText(write: StudioFlywheelRefusedWrite, code: StudioErrorCode | 'unreachable' | undefined, message: string): string {
  if (code === 'precondition_failed') return '评分服务没有运行'
  if (code === 'conflict') return CONFLICT_TEXTS[write]
  return message
}
