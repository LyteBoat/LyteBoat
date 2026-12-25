/**
 * The judged turns of one agent's span of days as the statistics fold them:
 * the narrow columns only, capability ids resolved through every merge, and
 * each rule that reads several columns decided once.
 * @module @lyteboat/flywheel-store/insight-turn-rows
 */

import type { Kysely } from 'kysely'
import { z } from 'zod'
import { FLYWHEEL_ATTRIBUTIONS } from '@lyteboat/contracts/flywheel'
import type { FlywheelDayRange } from '@lyteboat/contracts/flywheel'
import type { FlywheelTables } from './flywheel-tables.ts'
import type { FlywheelInsightCapabilityIndex } from './insight-capability-index.ts'

/** One judged turn of a span, with its capabilities resolved. */
export interface FlywheelInsightTurn {
  evaluationId: string
  sessionId: string
  turn: number
  askedAt: number
  /** The turn was turned away at admission. */
  rejected: boolean
  /** The turn failed to run, or ran into a limit. */
  runError: boolean
  firstTurn: boolean
  capabilityId: string | undefined
  priorCapabilityId: string | undefined
  /** The score when it counts; null when the turn has none or its verification call failed. */
  score: number | null
  verificationFailed: boolean
  boundary: string
  toolError: boolean
  /** The turn asked for clarification; `clarifying` while the next judged turn has not resolved it, `clarificationUnanswered` while no judged turn follows it. */
  clarification: boolean
  clarifying: boolean
  clarificationUnanswered: boolean
  clarificationCapabilityId: string | undefined
  newDemandCapabilityId: string | undefined
  contextLost: boolean
  handoff: string | undefined
}

const RUN_ERROR_OUTCOMES: ReadonlySet<string> = new Set(['errored', 'stopped_by_limit'])
const REJECTED_OUTCOME = 'rejected'

/**
 * @param outcome - how a turn ended, as its evaluation row records it.
 * @returns whether the turn reached a capability: it was neither turned away nor failed to run.
 */
export function isFlywheelOutcomeAccepted(outcome: string): boolean {
  return outcome !== REJECTED_OUTCOME && !RUN_ERROR_OUTCOMES.has(outcome)
}
const attributionsSchema = z.array(z.enum(FLYWHEEL_ATTRIBUTIONS))

/**
 * @param db - the handle.
 * @param span - the agent and the span, both days included.
 * @param capabilities - the agent's capabilities.
 * @param only - `new_demands` to read only the turns counted as a new demand.
 * @returns the span's judged turns, each session's together and in turn order.
 * @throws when a row's attributions are not what this build's schema knows.
 */
export async function readFlywheelInsightTurns(db: Kysely<FlywheelTables>, span: FlywheelDayRange & { agentId: string }, capabilities: FlywheelInsightCapabilityIndex, only?: 'new_demands'): Promise<FlywheelInsightTurn[]> {
  let spanRows = db.selectFrom('flywheel_turn_evaluations')
    .select(['id', 'session_id', 'turn', 'asked_at', 'outcome', 'first_turn', 'capability_id', 'prior_capability_id', 'score', 'boundary', 'verification', 'attributions', 'clarification', 'clarification_capability_id', 'clarification_resolved', 'new_demand_capability_id', 'context_lost', 'handoff'])
    .where('agent_id', '=', span.agentId)
    .where('day', '>=', span.fromDay)
    .where('day', '<=', span.toDay)
  if (only === 'new_demands') spanRows = spanRows.where('new_demand_capability_id', 'is not', null)
  const rows = await spanRows.orderBy('session_id').orderBy('turn').execute()
  // Most rows carry one of a few attribution lists, so each distinct text is parsed once.
  const toolErrorByText = new Map<string, boolean>()
  const hasToolError = (attributions: string): boolean => {
    let found = toolErrorByText.get(attributions)
    if (found === undefined) {
      found = attributionsSchema.parse(JSON.parse(attributions)).includes('tool_error')
      toolErrorByText.set(attributions, found)
    }
    return found
  }
  return rows.map((row) => {
    const verificationFailed = row.verification === 'verification_failed'
    return {
      evaluationId: row.id,
      sessionId: row.session_id,
      turn: row.turn,
      askedAt: Number(row.asked_at),
      rejected: row.outcome === REJECTED_OUTCOME,
      runError: RUN_ERROR_OUTCOMES.has(row.outcome),
      firstTurn: row.first_turn === 1,
      capabilityId: capabilities.canonicalId(row.capability_id),
      priorCapabilityId: capabilities.canonicalId(row.prior_capability_id),
      score: verificationFailed ? null : row.score,
      verificationFailed,
      boundary: row.boundary,
      toolError: hasToolError(row.attributions),
      clarification: row.clarification === 1,
      clarifying: row.clarification === 1 && row.clarification_resolved !== 1,
      clarificationUnanswered: row.clarification === 1 && row.clarification_resolved === null,
      clarificationCapabilityId: capabilities.canonicalId(row.clarification_capability_id),
      newDemandCapabilityId: capabilities.canonicalId(row.new_demand_capability_id),
      contextLost: row.context_lost === 1,
      handoff: row.handoff ?? undefined,
    }
  })
}

/**
 * @param turns - judged turns, each session's together.
 * @returns the turns session by session, in the order the sessions appear.
 */
export function flywheelInsightSessionsOf(turns: readonly FlywheelInsightTurn[]): FlywheelInsightTurn[][] {
  const sessions: FlywheelInsightTurn[][] = []
  let current: FlywheelInsightTurn[] = []
  for (const turn of turns) {
    if (current[0]?.sessionId !== turn.sessionId) {
      current = []
      sessions.push(current)
    }
    current.push(turn)
  }
  return sessions
}
