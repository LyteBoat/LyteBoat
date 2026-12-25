/**
 * The judged turns a daily report may quote: one day's evaluations that still
 * have their long text, the most telling first, each with its quote mark.
 * @module @lyteboat/flywheel-store/daily-report-samples
 */

import type { Kysely } from 'kysely'
import { z } from 'zod'
import { FLYWHEEL_ATTRIBUTIONS, FLYWHEEL_BOUNDARIES, FLYWHEEL_VERDICTS, flywheelTurnEvaluationSchema } from '@lyteboat/contracts/flywheel'
import type { FlywheelDailyReportSample } from '@lyteboat/contracts/flywheel'
import { FlywheelCapabilityDirectory, readFlywheelCapabilityRows } from './capability-rows.ts'
import type { FlywheelTables } from './flywheel-tables.ts'

const verdictSchema = z.enum(FLYWHEEL_VERDICTS)
const boundarySchema = z.enum(FLYWHEEL_BOUNDARIES)
const attributionsSchema = z.array(z.enum(FLYWHEEL_ATTRIBUTIONS))

/**
 * @param db - the handle, or a transaction on it.
 * @param agentId - the agent.
 * @param day - the day, `YYYY-MM-DD` in the agent's time zone.
 * @param limit - at most this many.
 * @returns the day's samples: a turn that lost context first, then one that asked for clarification, then a new demand, then the lowest scores (a turn without a score before any score), the latest judged first among equals; marks count from `Q1` in that order.
 */
export async function readFlywheelDailyReportSamples(db: Kysely<FlywheelTables>, agentId: string, day: string, limit: number): Promise<FlywheelDailyReportSample[]> {
  if (limit <= 0) return []
  const rows = await db.selectFrom('flywheel_turn_evaluations as scored')
    .innerJoin('flywheel_turn_evidence as kept', 'kept.evaluation_id', 'scored.id')
    .select([
      'scored.id', 'scored.session_id', 'scored.turn', 'scored.revision', 'scored.capability_id', 'scored.score', 'scored.verdict', 'scored.boundary',
      'scored.context_lost', 'scored.clarification', 'scored.new_demand_capability_id', 'scored.attributions',
      'kept.question_excerpt', 'kept.evaluation',
    ])
    .where('scored.agent_id', '=', agentId)
    .where('scored.day', '=', day)
    .orderBy('scored.context_lost', 'desc')
    .orderBy('scored.clarification', 'desc')
    // Dialects disagree on where a null sorts, so the two orders that rest on one spell it out.
    .orderBy(({ eb }) => eb.case().when('scored.new_demand_capability_id', 'is', null).then(1).else(0).end())
    .orderBy(({ eb }) => eb.case().when('scored.score', 'is', null).then(0).else(1).end())
    .orderBy('scored.score')
    .orderBy('scored.evaluated_at', 'desc')
    .orderBy('scored.id')
    .limit(limit)
    .execute()
  if (rows.length === 0) return []
  const capabilityRows = await readFlywheelCapabilityRows(db, agentId)
  const capabilities = new FlywheelCapabilityDirectory(capabilityRows)
  const names = new Map(capabilityRows.map(row => [row.capability_id, row.name]))
  const nameOf = (capabilityId: string | null): string | undefined => capabilityId === null ? undefined : names.get(capabilities.canonicalId(capabilityId))
  return rows.map((row, index): FlywheelDailyReportSample => {
    const capabilityName = nameOf(row.capability_id)
    const newDemand = nameOf(row.new_demand_capability_id)
    return {
      agentId,
      sessionId: row.session_id,
      turn: row.turn,
      ref: `Q${String(index + 1)}`,
      evaluationId: row.id,
      evaluationRevision: row.revision,
      questionExcerpt: row.question_excerpt,
      summary: flywheelTurnEvaluationSchema.parse(JSON.parse(row.evaluation)).summary,
      ...(capabilityName === undefined ? {} : { capabilityName }),
      score: row.score,
      verdict: verdictSchema.parse(row.verdict),
      boundary: boundarySchema.parse(row.boundary),
      contextLost: row.context_lost === 1,
      clarification: row.clarification === 1,
      ...(newDemand === undefined ? {} : { newDemand }),
      attributions: attributionsSchema.parse(JSON.parse(row.attributions)),
    }
  })
}
