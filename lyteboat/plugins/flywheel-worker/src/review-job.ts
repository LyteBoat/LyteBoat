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
import type {} from '@lyteboat/agent-inspector'
import type { FlywheelAgentProfile, FlywheelJobTarget, FlywheelJudgeFailure, FlywheelJudgeModel, FlywheelReviewJudging, FlywheelTurnMaterial, FlywheelTurnRef } from '@lyteboat/contracts/flywheel'
import type {} from '@lyteboat/flywheel-judge'
import type {} from '@lyteboat/flywheel-store'
import type {} from '@lyteboat/flywheel-store/agents'
import type {} from '@lyteboat/flywheel-store/reviews'
import type {} from '@lyteboat/session-index'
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

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)

/** The reading of a review turn's material and the call to the judge. */
export class FlywheelReviewJob {
  /**
   * @param ctx - the worker's context.
   * @param reviewConfig - how many earlier exchanges of the session the judge reads with the turn.
   */
  constructor(private readonly ctx: Context, private readonly reviewConfig: Pick<FlywheelWorkerConfig, 'priorTurns'>) {}

  /**
   * @param target - the review and its turn.
   * @param agent - the agent, with the model its turns are judged with.
   * @param signal - aborts the model calls.
   * @returns the judging; that the turn was skipped, when its log is gone or holds it only as imported history; the judge's failure; or why the attempt could not ask the judge: the session's log cannot be read (`session_unreadable`), the turn was cancelled by its user (`turn_cancelled`), the review is gone (`review_missing`), the agent's diagnosis file is invalid (`profile_invalid`), or no provider serves the model (`model_unavailable`).
   * @throws when the store cannot be read; the attempt is then left to its lease.
   */
  async run(target: Extract<FlywheelJobTarget, { kind: 'review' }>, agent: FlywheelServedAgent & { model: FlywheelJudgeModel }, signal: AbortSignal): Promise<FlywheelReviewAttemptOutcome> {
    const turn: FlywheelTurnRef = { agentId: target.agentId, sessionId: target.sessionId, turn: target.turn }
    let material: FlywheelTurnMaterial | undefined
    try {
      material = await this.ctx.sessionIndex.turnMaterial(turn, { prior: this.reviewConfig.priorTurns, nextQuestion: true })
    } catch (error: unknown) {
      this.ctx.logger.warn(`lyteboat flywheel worker: review ${target.reviewId}: session ${turn.sessionId} cannot be read: ${messageOf(error)}`)
      return { kind: 'unrunnable', errorCode: 'session_unreadable' }
    }
    if (material === undefined) return { kind: 'skipped' }
    // The log is the authority on how the turn ended: a turn its user cancelled is never judged.
    if (material.outcome === 'aborted') return { kind: 'unrunnable', errorCode: 'turn_cancelled' }
    const reading = await this.ctx.flywheelStoreReviews.read(target.agentId, target.reviewId)
    if (reading === undefined) return { kind: 'unrunnable', errorCode: 'review_missing' }
    let profile: FlywheelAgentProfile | undefined
    try {
      profile = this.ctx.flywheelJudge.readAgentProfile(agent.dir)
    } catch (error: unknown) {
      this.ctx.logger.warn(`lyteboat flywheel worker: review ${target.reviewId}: the diagnosis file of agent ${target.agentId} is invalid: ${messageOf(error)}`)
      return { kind: 'unrunnable', errorCode: 'profile_invalid' }
    }
    const capabilities = (await this.ctx.flywheelStoreAgents.capabilities(target.agentId)).filter(capability => capability.enabled && capability.mergedInto === undefined)
    const evaluation = await this.ctx.flywheelStore.readEvaluation(turn)
    const { activeSkill } = material
    const skillText = activeSkill === undefined ? undefined : (await this.ctx.agentInspector.skill(target.agentId, activeSkill))?.content
    const model = reading.review.scope.judgeModel ?? agent.model
    const outcome = await this.ctx.flywheelJudge.reviewTurn({
      material,
      capabilities,
      ...profile === undefined ? {} : { profile },
      ...skillText === undefined ? {} : { skillText },
      ...evaluation === undefined ? {} : { evaluation },
      model,
    }, signal)
    if (outcome.ok) return { kind: 'judged', judging: outcome.judging, ...activeSkill === undefined ? {} : { skill: activeSkill } }
    const { failure } = outcome
    // A failure that used tokens goes to the runner as the judge's, which counts them.
    if (failure.code !== 'model_unavailable' || failure.usedTokens > 0) return { kind: 'failed', failure }
    this.ctx.logger.warn(`lyteboat flywheel worker: review ${target.reviewId}: model ${model.provider}/${model.model} is not available`)
    return { kind: 'unrunnable', errorCode: 'model_unavailable' }
  }
}
