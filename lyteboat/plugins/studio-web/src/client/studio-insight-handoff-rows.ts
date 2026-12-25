/**
 * The rows of 能力雷达's 转出 table: one per handoff key, with the turns sent
 * there and the bar that compares the keys. Every handed-off turn was turned
 * away, so all of a key's turns are intercepted ones and none is a suggestion.
 * @module @lyteboat/studio-web/client/studio-insight-handoff-rows
 */

import type { FlywheelInsightHandoffs } from '@lyteboat/contracts/flywheel'

/** One handoff key's row. */
interface StudioInsightHandoffRow {
  key: string
  turnCount: number
  /** `turnCount` over the largest key's, for the bar. */
  ratio: number
  interceptedCount: number
  suggestedCount: number
}

/** The rows of a span's handoffs, in the order the statistics list the keys. */
export function studioInsightHandoffRows({ channels }: FlywheelInsightHandoffs): StudioInsightHandoffRow[] {
  const largest = Math.max(1, ...channels.map(channel => channel.turnCount))
  return channels.map(channel => ({
    key: channel.key,
    turnCount: channel.turnCount,
    ratio: channel.turnCount / largest,
    interceptedCount: channel.turnCount,
    suggestedCount: 0,
  }))
}
