/**
 * The rows of 用户心智's 首轮能力 and 结束方式: what the span's sessions
 * started with and how they ended, each under the name the page gives it.
 * @module @lyteboat/studio-web/client/studio-insight-session-rows
 */

import type { FlywheelInsightEntryShare, FlywheelInsightExitShare, FlywheelSessionEnding } from '@lyteboat/contracts/flywheel'
import { STUDIO_FLYWHEEL_LOW_TURN_BELOW, studioScoringTotalText } from './studio-flywheel-scoring.ts'

/** One row: its name, its sessions, and their share of the span's sessions. */
export interface StudioInsightSessionRow {
  key: string
  label: string
  count: number
  share: number
}

/** A session whose last turn scored this or more ended well; it repeats the flywheel's high-quality line, which the browser cannot import. */
export const STUDIO_INSIGHT_HIGH_ENDING_FROM = 4

/** A score shows one decimal, so the band under the high line is written as ending a tenth below it. */
const SCORE_TEXT_STEP = 0.1

const LOW_TEXT = studioScoringTotalText(STUDIO_FLYWHEEL_LOW_TURN_BELOW)
const HIGH_TEXT = studioScoringTotalText(STUDIO_INSIGHT_HIGH_ENDING_FROM)

const ENTRY_LABELS: Readonly<Record<Exclude<FlywheelInsightEntryShare['kind'], 'capability'>, string>> = {
  rejected: '首轮未受理',
  new_demand: '新需求',
  other: '开放澄清、其它',
}

const ENDING_LABELS: Readonly<Record<FlywheelSessionEnding, string>> = {
  first_turn_rejected: '首轮未受理后离开',
  rejected: '超范围结束',
  false_rejection: '误拦中断',
  boundary_violation: '红线越界异常结束',
  run_error: '系统异常结束',
  clarification_unanswered: '澄清未回复流失',
  unscored: '未评分',
  high_score: `高质量结束（≥ ${HIGH_TEXT} 分）`,
  fair_score: `正常完成（${LOW_TEXT}–${studioScoringTotalText(STUDIO_INSIGHT_HIGH_ENDING_FROM - SCORE_TEXT_STEP)} 分）`,
  low_score: `低分结束（< ${LOW_TEXT} 分）`,
}

/** The rows of 首轮能力, in the order the statistics list them: a built capability under its name, the rest under what the page calls them. */
export function studioInsightEntryRows(entries: readonly FlywheelInsightEntryShare[]): StudioInsightSessionRow[] {
  return entries.map(entry => entry.kind === 'capability'
    ? { key: `capability:${entry.capabilityId}`, label: entry.name, count: entry.count, share: entry.share }
    : { key: entry.kind, label: ENTRY_LABELS[entry.kind], count: entry.count, share: entry.share })
}

/** The rows of 结束方式, in the order the statistics list them. */
export function studioInsightExitRows(exits: readonly FlywheelInsightExitShare[]): StudioInsightSessionRow[] {
  return exits.map(exit => ({ key: exit.ending, label: ENDING_LABELS[exit.ending], count: exit.count, share: exit.share }))
}
