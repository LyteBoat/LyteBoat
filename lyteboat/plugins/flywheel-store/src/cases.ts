/**
 * The `flywheelStoreCases` service: what the store keeps of an issue's eval
 * case. The case file itself is written by the Studio into the agent's
 * directory; the store keeps the model's draft while one is asked for or
 * kept, and the id of the case once it is written. A method that names an
 * agent and an issue of another agent answers as if the issue did not exist.
 * @module @lyteboat/flywheel-store/cases
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { FlywheelCaseDrafting, FlywheelJobClaim } from '@lyteboat/contracts/flywheel'

/** The `flywheelStoreCases` service. */
export interface FlywheelStoreCases {
  /**
   * Ask for the model's draft of issues' eval cases, in one transaction: each
   * issue whose status allows the `convert` action and that has no case yet
   * gets its draft set `queued` and one `draft` job; any other is left out.
   * @param agentId - the agent.
   * @param issueIds - the issues.
   * @param batch - what tells this request's jobs from an earlier request's, so a draft can be written again.
   * @param now - the time.
   * @returns how many drafts were queued.
   */
  requestDrafts(agentId: string, issueIds: string[], batch: string, now: number): Promise<number>
  /**
   * Write the draft a `draft` job's attempt made, in one transaction: the
   * issue's draft becomes `ready`, and the job ends with the tokens the
   * drafting used settled against the agent's budget. An attempt that made no
   * draft ends its job through `flywheelStoreJobs.finish`, which marks the
   * draft `failed`.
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

/** Host service: the eval case drafts and case links of issues. */
export default class FlywheelStoreCasesService extends Service implements FlywheelStoreCases {
  static inject = ['flywheelStore']

  constructor(ctx: Context) {
    super(ctx, 'flywheelStoreCases')
  }

  requestDrafts(agentId: string, issueIds: string[], batch: string, now: number): Promise<number> {
    void [agentId, issueIds, batch, now]
    throw new Error('not implemented')
  }

  recordDraft(claim: FlywheelJobClaim, drafting: FlywheelCaseDrafting, now: number, durationMs?: number): Promise<boolean> {
    void [claim, drafting, now, durationMs]
    throw new Error('not implemented')
  }

  link(agentId: string, issueId: string, caseId: string, now: number): Promise<'linked' | 'status_not_allowed' | 'not_found'> {
    void [agentId, issueId, caseId, now]
    throw new Error('not implemented')
  }
}
