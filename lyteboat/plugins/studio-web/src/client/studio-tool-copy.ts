/**
 * How the tools page says when a tool reaches the model, and which part of its
 * JSON Schema it shows.
 * @module @lyteboat/studio-web/client/studio-tool-copy
 */

import type { StudioTool, StudioToolReach } from '@lyteboat/contracts/studio'

/** When a tool reaches the model: the words on the page, and the hover that explains them. */
export const STUDIO_TOOL_REACH_COPY: Readonly<Record<StudioToolReach, { text: string; explanation: string }>> = {
  always: { text: '一直可见', explanation: '每次请求模型都带上这个工具' },
  activated: { text: '激活后可见', explanation: '要求它的技能在用，或智能体的代码激活它以后，模型才看得到' },
  hidden: { text: '不可见', explanation: '这个工具是继承来的，工具策略没有放行' },
}

/** The parameters a tool declares: how many, and their schemas as text (empty for none). */
export function studioToolParameters({ parameters }: Pick<StudioTool, 'parameters'>): { count: number; text: string } {
  const properties = parameters['properties']
  if (typeof properties !== 'object' || properties === null) return { count: 0, text: '' }
  const count = Object.keys(properties).length
  return { count, text: count === 0 ? '' : JSON.stringify(properties, null, 2) }
}
