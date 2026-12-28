/**
 * The declared lengths of the flywheel's short text columns, in one place:
 * the migrations declare each column with the length it has here, and the
 * store refuses a longer value before it writes one. SQLite does not enforce
 * a declared length and MySQL in strict mode fails the statement, so the
 * check makes every dialect refuse the same values. A length is part of a
 * released migration: it changes only with a migration that alters the column.
 * @module @lyteboat/flywheel-store/flywheel-column-lengths
 */

import type { FlywheelTables } from './flywheel-tables.ts'

/** By table, each `varchar` column's length in characters. */
export const FLYWHEEL_COLUMN_LENGTHS = {
  flywheel_agents: { agent_id: 64, blocked_reason: 255, time_zone: 64, rate_tier: 16, budget_day: 10, worker_id: 255 },
  flywheel_capabilities: { agent_id: 64, capability_id: 64, kind: 16, skill: 255, name: 255, merged_into: 64 },
  flywheel_turn_evaluations: {
    id: 64, agent_id: 64, session_id: 128, user_id: 255, day: 10, trace_id: 255, outcome: 32,
    capability_id: 64, prior_capability_id: 64, verdict: 16, boundary: 32, verification: 32, attributions: 512,
    clarification_capability_id: 64, new_demand_capability_id: 64, handoff: 255,
    model: 255, rubric_version: 32, prompt_version: 32,
  },
  flywheel_turn_evidence: { evaluation_id: 64 },
  flywheel_jobs: {
    id: 64, dedupe_key: 64, kind: 16, agent_id: 64, batch: 64, day: 10, session_id: 128, review_id: 64,
    status: 16, worker_id: 255, error_code: 64,
  },
  flywheel_daily_reports: { agent_id: 64, day: 10, status: 16, error: 1024, error_code: 64, coverage: 512, model: 255, prompt_version: 32 },
  flywheel_reviews: { id: 64, agent_id: 64, kind: 16, name: 255, status: 16, created_by: 255 },
  flywheel_issues: {
    id: 64, review_id: 64, agent_id: 64, session_id: 128, user_id: 255, skill: 255, judge_status: 16, judge_error_code: 64, judge_error: 1024,
    verdict: 16, next_turn_signal: 16, failure_category: 32, category_override: 32, confirm_state: 16, confirmed_by: 255, status: 16,
    case_id: 64, fix_version: 64,
  },
} as const satisfies { readonly [Table in keyof FlywheelTables]: Readonly<Partial<Record<keyof FlywheelTables[Table], number>>> }

/**
 * Refuse a row that holds a text longer than its column declares.
 * @param table - the table the row is written to.
 * @param row - the row, or the columns of it a write sets.
 * @throws naming the column and its length, when a value has more characters.
 */
export function assertFlywheelTextFits<Table extends keyof FlywheelTables>(table: Table, row: Partial<FlywheelTables[Table]>): void {
  const lengths: Readonly<Record<string, number>> = FLYWHEEL_COLUMN_LENGTHS[table]
  for (const [column, value] of Object.entries(row)) {
    const length = lengths[column]
    if (length === undefined || typeof value !== 'string' || value.length <= length) continue
    // A declared length counts characters, and a character outside the basic plane is two units of a JavaScript string.
    const characters = Array.from(value).length
    if (characters > length) throw new Error(`lyteboat flywheel store: ${table}.${column} holds at most ${String(length)} characters, and the value to store has ${String(characters)}`)
  }
}
