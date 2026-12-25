/**
 * Judged turns for the insight tests: one line per turn, saying only what
 * differs from a good turn that exercised no capability.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelEvaluationRecord, FlywheelTurnEvaluation } from '@lyteboat/contracts/flywheel'
import { DAY_MS, MINUTE_MS, MORNING, sampleRecord, scoredCapability } from './flywheel-store-host.ts'

/** One judged turn to record. */
export interface InsightTurnSeed {
  sessionId: string
  turn: number
  /** When it was asked; `turn` minutes after 2026-03-10 09:00 in Asia/Shanghai when absent. */
  askedAt?: number
  /** The name of its primary capability. */
  capability?: string
  score?: number | null
  outcome?: FlywheelEvaluationRecord['outcome']
  evaluation?: Partial<FlywheelTurnEvaluation>
  record?: Partial<FlywheelEvaluationRecord>
}

/** The day of {@link MORNING} in Asia/Shanghai, the day before it, and the day after. */
export const TODAY = '2026-03-10'
export const YESTERDAY = '2026-03-09'
export const TOMORROW = '2026-03-11'

/**
 * @param days - how many days after {@link MORNING}; negative for before.
 * @param minutes - and how many minutes.
 * @returns that moment.
 */
export function morningPlus(days: number, minutes = 0): number {
  return MORNING + days * DAY_MS + minutes * MINUTE_MS
}

/**
 * Record judged turns in the order given.
 * @param ctx - a host whose store is available.
 * @param seeds - the turns.
 * @param agentId - the agent; `helper` when absent.
 */
export async function recordInsightTurns(ctx: Context, seeds: InsightTurnSeed[], agentId = 'helper'): Promise<void> {
  for (const seed of seeds) {
    const record = sampleRecord(seed.turn, {
      ...(seed.capability === undefined ? {} : { capabilities: [scoredCapability(seed.capability)] }),
      ...(seed.score === undefined ? {} : { score: seed.score }),
      ...seed.evaluation,
    }, {
      agentId,
      sessionId: seed.sessionId,
      questionExcerpt: `question of ${seed.sessionId} turn ${String(seed.turn)}`,
      ...(seed.askedAt === undefined ? {} : { askedAt: seed.askedAt }),
      ...(seed.outcome === undefined ? {} : { outcome: seed.outcome }),
      ...seed.record,
    })
    await ctx.flywheelStore.recordEvaluation(record, { now: record.askedAt + MINUTE_MS })
  }
}

/**
 * @param names - skill names.
 * @returns them as an agent's skills, a capability `skill-<name>` each.
 */
export function insightSkills(...names: string[]): { capabilityId: string; skill: string; name: string; description: string }[] {
  return names.map(name => ({ capabilityId: `skill-${name.toLowerCase()}`, skill: name.toLowerCase(), name, description: `Does ${name}.` }))
}
