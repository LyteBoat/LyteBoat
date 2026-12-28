/**
 * How the worker judges one turn of a deep review: it reads the turn's
 * material with the next turn's question, the turn's stored automatic
 * evaluation, the agent's diagnosis file, and the active skill's own text,
 * has the judge review the turn with the model the review names (else the
 * agent's judging model), and answers what the attempt came to. It ends no
 * job: the job runner writes the attempt's end under its lease.
 * @module @lyteboat/flywheel-worker/review-job
 */

import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelJobTarget, FlywheelJudgeFailure, FlywheelJudgeModel, FlywheelReviewJudging } from '@lyteboat/contracts/flywheel'
import type { FlywheelWorkerConfig } from './flywheel-worker-config.ts'
import type { FlywheelServedAgent } from './served-agents.ts'

/** What one attempt at a review turn came to. */
type FlywheelReviewAttemptOutcome =
  | {
    kind: 'judged'
    judging: FlywheelReviewJudging
    /** The skill active when the turn ended, as the log says. */
    skill?: string
  }
  /** The turn's log is gone: the turn is skipped, and its job is done. */
  | { kind: 'skipped' }
  /** The judge gave no judging; a failure another try can get past puts the job back. */
  | { kind: 'failed'; failure: FlywheelJudgeFailure }
  /** The attempt could not ask the judge, and another try would not either: the job fails with the code. */
  | { kind: 'unrunnable'; errorCode: string }

/** The reading of a review turn's material and the call to the judge. */
export class FlywheelReviewJob {
  /**
   * @param ctx - the worker's context.
   * @param reviewConfig - how many earlier exchanges of the session the judge reads with the turn.
   */
  constructor(protected readonly ctx: Context, protected readonly reviewConfig: Pick<FlywheelWorkerConfig, 'priorTurns'>) {}

  /**
   * @param target - the review and its turn.
   * @param agent - the agent, with the model its turns are judged with.
   * @param signal - aborts the model calls.
   * @returns the judging, that the turn was skipped, the judge's failure, or why the attempt could not ask the judge.
   * @throws when the store cannot be read; the attempt is then left to its lease.
   */
  run(target: Extract<FlywheelJobTarget, { kind: 'review' }>, agent: FlywheelServedAgent & { model: FlywheelJudgeModel }, signal: AbortSignal): Promise<FlywheelReviewAttemptOutcome> {
    void [target, agent, signal]
    throw new Error('not implemented')
  }
}
