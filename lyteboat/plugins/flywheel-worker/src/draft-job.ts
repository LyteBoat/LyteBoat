/**
 * How the worker drafts the eval case of one issue: it reads the issue, its
 * turn's material with the earlier exchanges a draft may carry, and the names
 * of the agent's skills and tools, has the judge write the draft with the
 * agent's judging model, and answers what the attempt came to. It ends no
 * job: the job runner writes the attempt's end under its lease.
 * @module @lyteboat/flywheel-worker/draft-job
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@lyteboat/agent-inspector'
import { FLYWHEEL_CASE_PRIOR_TURNS, FLYWHEEL_ISSUE_ACTION_STATUSES } from '@lyteboat/contracts/flywheel'
import type { FlywheelCaseDrafting, FlywheelJobTarget, FlywheelJudgeFailure, FlywheelJudgeModel, FlywheelTurnMaterial } from '@lyteboat/contracts/flywheel'
import type {} from '@lyteboat/flywheel-judge'
import type {} from '@lyteboat/flywheel-store/issues'
import type {} from '@lyteboat/session-index'
import type { FlywheelServedAgent } from './served-agents.ts'

/** What one attempt at an eval case draft came to. */
type FlywheelDraftAttemptOutcome =
  | { kind: 'drafted'; drafting: FlywheelCaseDrafting }
  /** The judge gave no draft; a failure another try can get past puts the job back. */
  | { kind: 'failed'; failure: FlywheelJudgeFailure }
  /** The attempt could not ask the judge, and another try would not either: the job fails with the code. */
  | { kind: 'unrunnable'; errorCode: string }

/** The statuses an issue's eval case is drafted and written in. */
const CONVERTIBLE_STATUSES: ReadonlySet<string> = new Set(FLYWHEEL_ISSUE_ACTION_STATUSES.convert)

/** The reading of an issue's material and the call to the judge. */
export class FlywheelDraftJob {
  /** @param ctx - the worker's context. */
  constructor(private readonly ctx: Context) {}

  /**
   * @param target - the issue, by its review and turn.
   * @param agent - the agent, with the model its turns are judged with.
   * @param signal - aborts the model calls.
   * @returns the draft; the judge's failure; or why the attempt could not ask the judge: the issue is gone (`issue_missing`), has its case already (`case_written`), or left the statuses a case is written in (`status_not_allowed`), the session's log cannot be read (`session_unreadable`) or no longer holds the turn (`session_missing`), or the catalog does not hold the agent (`agent_missing`).
   * @throws when the store cannot be read; the attempt is then left to its lease.
   */
  async run(target: Extract<FlywheelJobTarget, { kind: 'draft' }>, agent: FlywheelServedAgent & { model: FlywheelJudgeModel }, signal: AbortSignal): Promise<FlywheelDraftAttemptOutcome> {
    const { agentId, reviewId, sessionId, turn } = target
    const issue = await this.ctx.flywheelStoreIssues.read(agentId, { reviewId, sessionId, turn })
    if (issue === undefined) return { kind: 'unrunnable', errorCode: 'issue_missing' }
    // A person may write the case from the draft read off the log while the job waits; the model's draft would then be kept nowhere.
    if (issue.caseId !== undefined) return { kind: 'unrunnable', errorCode: 'case_written' }
    // A person may reject the issue, or take its confirmation back, while the job waits; nobody would read the draft.
    if (!CONVERTIBLE_STATUSES.has(issue.status)) return { kind: 'unrunnable', errorCode: 'status_not_allowed' }
    let material: FlywheelTurnMaterial | undefined
    try {
      material = await this.ctx.sessionIndex.turnMaterial({ agentId, sessionId, turn }, { prior: FLYWHEEL_CASE_PRIOR_TURNS, nextQuestion: false })
    } catch (error: unknown) {
      this.ctx.logger.warn(`lyteboat flywheel worker: the eval case draft of issue ${issue.id}: session ${sessionId} cannot be read: ${error instanceof Error ? error.message : String(error)}`)
      return { kind: 'unrunnable', errorCode: 'session_unreadable' }
    }
    if (material === undefined) return { kind: 'unrunnable', errorCode: 'session_missing' }
    const [skills, tools] = await Promise.all([this.ctx.agentInspector.skills(agentId), this.ctx.agentInspector.tools(agentId)])
    if (skills === undefined || tools === undefined) return { kind: 'unrunnable', errorCode: 'agent_missing' }
    const outcome = await this.ctx.flywheelJudge.draftEvalCase({
      material,
      issue,
      skills: skills.skills.map(skill => skill.name),
      // A tool the policy hides never reaches the model, so no turn can be expected to call it.
      tools: tools.filter(tool => tool.reach !== 'hidden').map(tool => tool.name),
      model: agent.model,
    }, signal)
    return outcome.ok ? { kind: 'drafted', drafting: outcome.drafting } : { kind: 'failed', failure: outcome.failure }
  }
}
