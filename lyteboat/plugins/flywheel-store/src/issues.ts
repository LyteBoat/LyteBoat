/**
 * The `flywheelStoreIssues` service: the issue ledger. An issue is a review
 * turn whose verdict is `bad`, `fair`, or `uncertain`: a person confirms or
 * rejects it, and from there it is marked fixed, verified, or reopened. No
 * state changes by itself. A method that names an agent and an issue of
 * another agent answers as if the issue did not exist.
 * @module @lyteboat/flywheel-store/issues
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { FlywheelConfirmState, FlywheelFailureCategory, FlywheelIssue, FlywheelIssueStatus, FlywheelTurnRef } from '@lyteboat/contracts/flywheel'
import { assertFlywheelTextFits } from './flywheel-column-lengths.ts'
import type { FlywheelDatabase } from './flywheel-database.ts'
import type { FlywheelIssuesTable } from './flywheel-tables.ts'
import { moveFlywheelIssues } from './issue-actions.ts'
import { countFlywheelIssuesByStatus, isFlywheelLedgerRow, latestFlywheelIssueRowPerTurn } from './issue-ledger.ts'
import { flywheelIssueId, flywheelIssueOf } from './issue-rows.ts'
import { sharedFlywheelDatabase } from './shared-flywheel-database.ts'

/** What a person decides about a judged review turn. */
export interface FlywheelIssueConfirmation {
  agentId: string
  issueId: string
  /** `pending` takes an earlier decision back. */
  state: FlywheelConfirmState
  /** The category in place of the review's; null removes an earlier correction, absent leaves it. */
  category?: FlywheelFailureCategory | null
  /** Why it went wrong; an empty text removes an earlier one, absent leaves it. */
  rootCause?: string
  /** The Studio account that decides. */
  actor: string
}

/** Which issues a listing covers, newest question first. */
export interface FlywheelIssueQuery {
  agentId: string
  /** Only issues in these statuses; absent: every status but `dismissed`. */
  statuses?: FlywheelIssueStatus[]
  /** Only one session's review turns, issues or not. */
  sessionId?: string
  /** With `sessionId`: of each turn, only the row of the latest review that judged it, and where none did, the row written last. */
  latestPerTurn?: true
  limit: number
}

/** The `flywheelStoreIssues` service. */
export interface FlywheelStoreIssues {
  /**
   * Write what a person decided about a judged review turn. Confirming makes
   * an `open` or `dismissed` issue `confirmed`, rejecting makes it
   * `dismissed`, and `pending` makes it `open` again; an issue that already
   * has an eval case or a fix keeps its status when it is confirmed, and is
   * neither rejected nor taken back.
   * @param confirmation - the issue, the decision, and who decides.
   * @param now - the time.
   * @returns the issue as written; `not_judged` for a turn without a judgment; `status_not_allowed`, with nothing written, for a rejection or a taking back of an issue that is `converted`, `fixed`, `verified`, or `reopened`.
   * @throws with nothing written, when the account's name is longer than its column holds.
   */
  confirm(confirmation: FlywheelIssueConfirmation, now: number): Promise<FlywheelIssue | 'not_found' | 'not_judged' | 'status_not_allowed'>
  /**
   * @param query - which issues.
   * @returns the agent's issues by status, whatever the query's statuses, and the rows that match, at most `limit`. A row counts as an issue when it is not `dismissed` and is past `open`, or `open` with a verdict that is not `good`; `counts.dismissed` is how many were dismissed.
   */
  list(query: FlywheelIssueQuery): Promise<{ counts: Record<FlywheelIssueStatus, number>; issues: FlywheelIssue[] }>
  /**
   * @param agentId - the agent.
   * @param issue - the row's id, or the review and turn it belongs to.
   * @returns the review turn, or undefined when the agent has none such.
   */
  read(agentId: string, issue: string | (Pick<FlywheelTurnRef, 'sessionId' | 'turn'> & { reviewId: string })): Promise<FlywheelIssue | undefined>
  /**
   * Mark issues fixed in one transaction, with the version that fixes them.
   * @param agentId - the agent.
   * @param issueIds - the issues.
   * @param fixVersion - the version.
   * @param now - the time.
   * @returns how many were marked; `status_not_allowed`, with nothing written, when one of them is unknown or in a status the `fix` action does not allow.
   */
  markFixed(agentId: string, issueIds: string[], fixVersion: string, now: number): Promise<number | 'status_not_allowed'>
  /**
   * Mark fixed issues verified, or fixed and verified ones reopened, in one transaction.
   * @param agentId - the agent.
   * @param issueIds - the issues.
   * @param action - the state they take.
   * @param now - the time.
   * @returns how many were marked; `status_not_allowed`, with nothing written, when one of them is unknown or in a status the action does not allow.
   */
  verify(agentId: string, issueIds: string[], action: 'verified' | 'reopened', now: number): Promise<number | 'status_not_allowed'>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelStoreIssues: FlywheelStoreIssues
  }
}

/** The statuses a confirmation does not move and no other decision is taken in: the issue already has an eval case or a fix. */
const STATUSES_PAST_CONFIRMATION: ReadonlySet<string> = new Set<FlywheelIssueStatus>(['converted', 'fixed', 'verified', 'reopened'])

function statusAfterDecision(status: string, state: FlywheelConfirmState): string {
  if (state === 'rejected') return 'dismissed'
  if (state === 'pending') return 'open'
  return STATUSES_PAST_CONFIRMATION.has(status) ? status : 'confirmed'
}

/** Host service: the issue ledger. */
export default class FlywheelStoreIssuesService extends Service implements FlywheelStoreIssues {
  static inject = ['flywheelStore']
  private readonly database: FlywheelDatabase

  constructor(ctx: Context) {
    super(ctx, 'flywheelStoreIssues')
    this.database = sharedFlywheelDatabase(ctx)
  }

  confirm(confirmation: FlywheelIssueConfirmation, now: number): Promise<FlywheelIssue | 'not_found' | 'not_judged' | 'status_not_allowed'> {
    const { agentId, issueId, state, category, rootCause } = confirmation
    const decided = state !== 'pending'
    return this.database.handle().transaction().execute(async (trx) => {
      const row = await trx.selectFrom('flywheel_issues').selectAll().where('id', '=', issueId).where('agent_id', '=', agentId).executeTakeFirst()
      if (row === undefined) return 'not_found'
      if (row.judge_status !== 'done') return 'not_judged'
      if (state !== 'confirmed' && STATUSES_PAST_CONFIRMATION.has(row.status)) return 'status_not_allowed'
      const columns: Partial<FlywheelIssuesTable> = {
        confirm_state: state,
        confirmed_by: decided ? confirmation.actor : null,
        confirmed_at: decided ? now : null,
        status: statusAfterDecision(row.status, state),
        ...(category === undefined ? {} : { category_override: category }),
        ...(rootCause === undefined ? {} : { root_cause: rootCause === '' ? null : rootCause }),
        updated_at: now,
      }
      assertFlywheelTextFits('flywheel_issues', columns)
      await trx.updateTable('flywheel_issues').set(columns).where('id', '=', issueId).execute()
      return flywheelIssueOf({ ...row, ...columns })
    })
  }

  async list(query: FlywheelIssueQuery): Promise<{ counts: Record<FlywheelIssueStatus, number>; issues: FlywheelIssue[] }> {
    const { agentId, statuses, sessionId } = query
    const db = this.database.handle()
    const counts = await countFlywheelIssuesByStatus(db, agentId)
    // No dialect agrees on an empty `in ()`; no status matches none.
    if (statuses?.length === 0) return { counts, issues: [] }
    let matching = db.selectFrom('flywheel_issues').selectAll().where('agent_id', '=', agentId)
    if (statuses !== undefined) matching = matching.where('status', 'in', statuses)
    if (sessionId !== undefined) matching = matching.where('session_id', '=', sessionId)
    else matching = matching.where(isFlywheelLedgerRow)
    if (sessionId === undefined && statuses === undefined) matching = matching.where('status', '<>', 'dismissed')
    matching = matching.orderBy('asked_at', 'desc').orderBy('id', 'desc')
    // Which row stands for a turn is decided over all of the turn's rows, so the limit cuts after it.
    const rows = query.latestPerTurn === true
      ? latestFlywheelIssueRowPerTurn(await matching.execute()).slice(0, query.limit)
      : await matching.limit(query.limit).execute()
    return { counts, issues: rows.map(flywheelIssueOf) }
  }

  async read(agentId: string, issue: string | (Pick<FlywheelTurnRef, 'sessionId' | 'turn'> & { reviewId: string })): Promise<FlywheelIssue | undefined> {
    const id = typeof issue === 'string' ? issue : flywheelIssueId(issue.reviewId, issue)
    const row = await this.database.handle().selectFrom('flywheel_issues').selectAll().where('id', '=', id).where('agent_id', '=', agentId).executeTakeFirst()
    return row === undefined ? undefined : flywheelIssueOf(row)
  }

  markFixed(agentId: string, issueIds: string[], fixVersion: string, now: number): Promise<number | 'status_not_allowed'> {
    return moveFlywheelIssues(this.database.handle(), { agentId, issueIds, action: 'fix', columns: { status: 'fixed', fix_version: fixVersion, fixed_at: now, updated_at: now } })
  }

  verify(agentId: string, issueIds: string[], action: 'verified' | 'reopened', now: number): Promise<number | 'status_not_allowed'> {
    return moveFlywheelIssues(this.database.handle(), { agentId, issueIds, action: action === 'verified' ? 'verify' : 'reopen', columns: { status: action, verified_at: now, updated_at: now } })
  }
}
