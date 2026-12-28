/**
 * How the worker drafts the eval case of one issue: it reads the issue, its
 * turn's material with the earlier exchanges a draft may carry, and the names
 * of the agent's skills and tools, has the judge write the draft with the
 * agent's judging model, and answers what the attempt came to. It ends no
 * job: the job runner writes the attempt's end under its lease.
 * @module @lyteboat/flywheel-worker/draft-job
 */

import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelCaseDrafting, FlywheelJobTarget, FlywheelJudgeFailure, FlywheelJudgeModel } from '@lyteboat/contracts/flywheel'
import type { FlywheelServedAgent } from './served-agents.ts'

/** What one attempt at an eval case draft came to. */
type FlywheelDraftAttemptOutcome =
  | { kind: 'drafted'; drafting: FlywheelCaseDrafting }
  /** The judge gave no draft; a failure another try can get past puts the job back. */
  | { kind: 'failed'; failure: FlywheelJudgeFailure }
  /** The attempt could not ask the judge, and another try would not either: the job fails with the code. */
  | { kind: 'unrunnable'; errorCode: string }

/** The reading of an issue's material and the call to the judge. */
export class FlywheelDraftJob {
  /** @param ctx - the worker's context. */
  constructor(protected readonly ctx: Context) {}

  /**
   * @param target - the issue, by its review and turn.
   * @param agent - the agent, with the model its turns are judged with.
   * @param signal - aborts the model calls.
   * @returns the draft, the judge's failure, or why the attempt could not ask the judge.
   * @throws when the store cannot be read; the attempt is then left to its lease.
   */
  run(target: Extract<FlywheelJobTarget, { kind: 'draft' }>, agent: FlywheelServedAgent & { model: FlywheelJudgeModel }, signal: AbortSignal): Promise<FlywheelDraftAttemptOutcome> {
    void [target, agent, signal]
    throw new Error('not implemented')
  }
}
