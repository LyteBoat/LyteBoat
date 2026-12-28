/**
 * The `flywheelStoreCases` service: what the store keeps of an issue's eval
 * case. The case file itself is written by the Studio into the agent's
 * directory; the store keeps the model's draft while one is asked for or
 * kept, and the id of the case once it is written. A method that names an
 * agent and an issue of another agent answers as if the issue did not exist.
 * @module @lyteboat/flywheel-store/cases
 */

import { Context, Service } from '@deepseek-ai/cordis'
import { FLYWHEEL_ISSUE_ACTION_STATUSES, flywheelCaseDraftStateSchema } from '@lyteboat/contracts/flywheel'
import type { FlywheelCaseDraftState, FlywheelCaseDrafting, FlywheelJobClaim } from '@lyteboat/contracts/flywheel'
import { assertFlywheelTextFits } from './flywheel-column-lengths.ts'
import type { FlywheelDatabase } from './flywheel-database.ts'
import { markFlywheelDraftJobEnded } from './draft-job-ends.ts'
import { flywheelIssueId } from './issue-rows.ts'
import { chargeFlywheelJobAttempt, endFlywheelJobAttempt, flywheelJobRow, isFlywheelJobClaimCurrent } from './job-rows.ts'
import { sharedFlywheelDatabase } from './shared-flywheel-database.ts'

/** The `flywheelStoreCases` service. */
export interface FlywheelStoreCases {
  /**
   * Ask for the model's draft of issues' eval cases, in one transaction: each
   * issue whose status allows the `convert` action and that has no case yet
   * gets its draft set `queued` and one `draft` job; any other is left out,
   * and so is an issue whose draft is `queued` already, which has its job.
   * @param agentId - the agent.
   * @param issueIds - the issues.
   * @param batch - what tells this request's jobs from an earlier request's, so a draft can be written again.
   * @param now - the time.
   * @returns how many drafts were queued.
   * @throws with nothing written, when the batch is longer than its column holds.
   */
  requestDrafts(agentId: string, issueIds: string[], batch: string, now: number): Promise<number>
  /**
   * Write the draft a `draft` job's attempt made, in one transaction: the
   * issue's draft becomes `ready`, and the job ends with the tokens the
   * drafting used settled against the agent's budget. An issue whose case was
   * written meanwhile keeps no draft, and one whose status no longer allows
   * the `convert` action has its draft, while still `queued`, marked `failed`
   * with the code `status_not_allowed`; the job ends all the same. An attempt
   * that made no draft ends its job through `flywheelStoreJobs.finish`, which
   * marks the draft `failed`.
   * @param claim - the attempt's lease; a `draft` job's.
   * @param drafting - the draft and what it cost.
   * @param now - the time.
   * @param durationMs - how long the attempt ran, for the job.
   * @returns false, with nothing written but the tokens the drafting used, when the claim's fence is no longer the job's.
   * @throws when the claim is not a `draft` job's.
   */
  recordDraft(claim: FlywheelJobClaim, drafting: FlywheelCaseDrafting, now: number, durationMs?: number): Promise<boolean>
  /**
   * Record that an issue's eval case was written: the issue takes the case's
   * id and the time, a `confirmed` issue becomes `converted` (a `reopened`
   * one stays), and its draft is cleared.
   * @param agentId - the agent.
   * @param issueId - the issue.
   * @param caseId - the id inside the case file.
   * @param now - the time.
   * @returns `status_not_allowed`, with nothing written, for an issue whose status does not allow the `convert` action or that has a case already.
   * @throws with nothing written, when the case id is longer than its column holds.
   */
  link(agentId: string, issueId: string, caseId: string, now: number): Promise<'linked' | 'status_not_allowed' | 'not_found'>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelStoreCases: FlywheelStoreCases
  }
}

/** The statuses an issue's eval case is drafted and written in. */
const CONVERTIBLE_STATUSES: ReadonlySet<string> = new Set(FLYWHEEL_ISSUE_ACTION_STATUSES.convert)

/** The error code of a draft whose issue left the statuses a case is written in while its job ran. */
const FLYWHEEL_DRAFT_STATUS_NOT_ALLOWED = 'status_not_allowed'

function isDraftQueued(caseDraft: string | null): boolean {
  return caseDraft !== null && flywheelCaseDraftStateSchema.parse(JSON.parse(caseDraft)).status === 'queued'
}

/** Host service: the eval case drafts and case links of issues. */
export default class FlywheelStoreCasesService extends Service implements FlywheelStoreCases {
  static inject = ['flywheelStore']
  private readonly database: FlywheelDatabase

  constructor(ctx: Context) {
    super(ctx, 'flywheelStoreCases')
    this.database = sharedFlywheelDatabase(ctx)
  }

  async requestDrafts(agentId: string, issueIds: string[], batch: string, now: number): Promise<number> {
    assertFlywheelTextFits('flywheel_jobs', { batch })
    // No dialect agrees on an empty `in ()`; no issue asks for no draft.
    if (issueIds.length === 0) return 0
    const { datasource } = this.database
    const queuedState: FlywheelCaseDraftState = { status: 'queued' }
    return this.database.handle().transaction().execute(async (trx) => {
      const issues = await trx.selectFrom('flywheel_issues')
        .select(['id', 'review_id', 'session_id', 'turn', 'status', 'case_id', 'case_draft'])
        .where('agent_id', '=', agentId).where('id', 'in', issueIds)
        .orderBy('asked_at').orderBy('id')
        .execute()
      let queued = 0
      for (const issue of issues) {
        if (!CONVERTIBLE_STATUSES.has(issue.status) || issue.case_id !== null || isDraftQueued(issue.case_draft)) continue
        const job = flywheelJobRow({ kind: 'draft', agentId, sessionId: issue.session_id, turn: issue.turn, reviewId: issue.review_id, batch }, now, queued)
        assertFlywheelTextFits('flywheel_jobs', job)
        // A batch asked for twice keeps its first job, and the draft that job wrote.
        if (!await datasource.upsert(trx, { table: 'flywheel_jobs', row: job, key: ['dedupe_key'], update: [] })) continue
        await trx.updateTable('flywheel_issues').set({ case_draft: JSON.stringify(queuedState), updated_at: now }).where('id', '=', issue.id).execute()
        queued += 1
      }
      return queued
    })
  }

  async recordDraft(claim: FlywheelJobClaim, drafting: FlywheelCaseDrafting, now: number, durationMs?: number): Promise<boolean> {
    const { target } = claim.job
    if (target.kind !== 'draft') throw new Error(`lyteboat flywheel store: job ${claim.job.id} is a ${target.kind} job; only a draft job writes an eval case draft`)
    const { usedTokens } = drafting
    const readyState: FlywheelCaseDraftState = { status: 'ready', draft: drafting.draft, ...(drafting.stamp === undefined ? {} : { stamp: drafting.stamp }) }
    return this.database.handle().transaction().execute(async (trx) => {
      if (!await isFlywheelJobClaimCurrent(trx, claim)) {
        await chargeFlywheelJobAttempt(trx, claim, usedTokens, now)
        return false
      }
      const kept = await trx.updateTable('flywheel_issues')
        .set({ case_draft: JSON.stringify(readyState), updated_at: now })
        .where('id', '=', flywheelIssueId(target.reviewId, target)).where('agent_id', '=', target.agentId).where('case_id', 'is', null)
        .where('status', 'in', [...FLYWHEEL_ISSUE_ACTION_STATUSES.convert])
        .executeTakeFirst()
      // A draft left `queued` on an issue a person moved on from would wait for a job that has ended.
      if (kept.numUpdatedRows === 0n) await markFlywheelDraftJobEnded(trx, target, FLYWHEEL_DRAFT_STATUS_NOT_ALLOWED, now)
      return endFlywheelJobAttempt(trx, claim, { status: 'done', now, usedTokens, ...(durationMs === undefined ? {} : { durationMs }) })
    })
  }

  async link(agentId: string, issueId: string, caseId: string, now: number): Promise<'linked' | 'status_not_allowed' | 'not_found'> {
    assertFlywheelTextFits('flywheel_issues', { case_id: caseId })
    return this.database.handle().transaction().execute(async (trx) => {
      const issue = await trx.selectFrom('flywheel_issues').select(['status', 'case_id']).where('id', '=', issueId).where('agent_id', '=', agentId).executeTakeFirst()
      if (issue === undefined) return 'not_found'
      if (!CONVERTIBLE_STATUSES.has(issue.status) || issue.case_id !== null) return 'status_not_allowed'
      await trx.updateTable('flywheel_issues')
        .set({ case_id: caseId, converted_at: now, status: issue.status === 'confirmed' ? 'converted' : issue.status, case_draft: null, updated_at: now })
        .where('id', '=', issueId)
        .execute()
      return 'linked'
    })
  }
}
