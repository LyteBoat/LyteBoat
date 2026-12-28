/**
 * Every agent's issues, counted for the overview in one grouped statement:
 * how many stand open, confirmed, and fixed now, how many confirmed ones
 * wait for an eval case, and how many were handled, and got their eval case,
 * inside a window of time. Only the ledger's rows that are not dismissed
 * count.
 * @module @lyteboat/flywheel-store/insight-issue-flow
 */

import { sql, type Kysely, type RawBuilder } from 'kysely'
import type { FlywheelIssueFlow, FlywheelIssueStatus } from '@lyteboat/contracts/flywheel'
import type { FlywheelTables } from './flywheel-tables.ts'
import { isFlywheelLedgerRow } from './issue-ledger.ts'

const DISMISSED: FlywheelIssueStatus = 'dismissed'
const OPEN: FlywheelIssueStatus = 'open'
const CONFIRMED: FlywheelIssueStatus = 'confirmed'
/** Verified issues are fixed ones too: leaving them out would shrink the figure as fixes hold. */
const FIXED_STATUSES: readonly FlywheelIssueStatus[] = ['fixed', 'verified']

/** A sum is null or a decimal text on some dialects, so each count is read through `Number`. */
function countWhere(condition: RawBuilder<unknown>): RawBuilder<number | string | null> {
  return sql<number | string | null>`sum(case when ${condition} then 1 else 0 end)`
}

/** @returns an agent's flow with no issue. */
export function emptyFlywheelIssueFlow(): FlywheelIssueFlow {
  return { open: 0, confirmed: 0, fixed: 0, awaitingCase: 0, handledInWindow: 0, convertedInWindow: 0 }
}

/**
 * @param db - the handle.
 * @param agentIds - the agents.
 * @param window - the window (epoch ms); its end is not included.
 * @returns the flow of each agent that has an issue, by agent id.
 */
export async function readFlywheelIssueFlows(db: Kysely<FlywheelTables>, agentIds: readonly string[], window: { since: number; until: number }): Promise<Map<string, FlywheelIssueFlow>> {
  const flows = new Map<string, FlywheelIssueFlow>()
  // No dialect agrees on an empty `in ()`.
  if (agentIds.length === 0) return flows
  const inWindow = (column: 'confirmed_at' | 'fixed_at' | 'converted_at'): RawBuilder<unknown> => sql`(${sql.ref(column)} >= ${window.since} and ${sql.ref(column)} < ${window.until})`
  const rows = await db.selectFrom('flywheel_issues')
    .select([
      'agent_id',
      countWhere(sql`status = ${OPEN}`).as('open'),
      countWhere(sql`status = ${CONFIRMED}`).as('confirmed'),
      countWhere(sql`status in (${sql.join(FIXED_STATUSES)})`).as('fixed'),
      countWhere(sql`status = ${CONFIRMED} and case_id is null`).as('awaiting_case'),
      countWhere(sql`(confirm_state = 'confirmed' and ${inWindow('confirmed_at')}) or ${inWindow('fixed_at')}`).as('handled'),
      countWhere(sql`case_id is not null and ${inWindow('converted_at')}`).as('converted'),
    ])
    .where('agent_id', 'in', agentIds)
    .where('status', '<>', DISMISSED)
    .where(isFlywheelLedgerRow)
    .groupBy('agent_id')
    .execute()
  for (const row of rows) {
    flows.set(row.agent_id, {
      open: Number(row.open ?? 0),
      confirmed: Number(row.confirmed ?? 0),
      fixed: Number(row.fixed ?? 0),
      awaitingCase: Number(row.awaiting_case ?? 0),
      handledInWindow: Number(row.handled ?? 0),
      convertedInWindow: Number(row.converted ?? 0),
    })
  }
  return flows
}
