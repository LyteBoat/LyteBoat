/**
 * The turns a deep review is started with, each read from its automatic
 * evaluation: the turns a person picked, the lowest-scored turns of one day
 * that a filter matches, or, for a recheck, the lowest-scored turns asked
 * since a fix. A turn that was never scored cannot be picked. Before a
 * review is created, the turns whose latest review turn a person already
 * confirmed or rejected are left out: a person's decision is not asked for
 * twice.
 * @module @lyteboat/studio-api/studio-flywheel-review-targets
 */

import { FLYWHEEL_REVIEW_MAX_TURNS } from '@lyteboat/contracts/flywheel'
import type { FlywheelStoredEvaluation, FlywheelTurnFilter } from '@lyteboat/contracts/flywheel'
import type { FlywheelReviewTurnSeed } from '@lyteboat/flywheel-store/reviews'
import { StudioApiError } from './studio-api-router.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelReviewTargetServices = Pick<StudioFlywheelServices, 'store' | 'agents' | 'issues'>

/** The review turns of a whole session, however many. */
const EVERY_TURN_OF_A_SESSION = Number.MAX_SAFE_INTEGER

/** Each evaluation as the seed of a review turn; its skill is the one its primary capability stands for. */
async function seedsOf({ agents }: StudioFlywheelReviewTargetServices, agentId: string, evaluations: readonly FlywheelStoredEvaluation[]): Promise<FlywheelReviewTurnSeed[]> {
  const skills = new Map((await agents.capabilities(agentId)).map(capability => [capability.capabilityId, capability.skill]))
  return evaluations.map((evaluation) => {
    const skill = evaluation.capabilityId === undefined ? undefined : skills.get(evaluation.capabilityId)
    return {
      sessionId: evaluation.sessionId,
      turn: evaluation.turn,
      askedAt: evaluation.askedAt,
      ...evaluation.userId === undefined ? {} : { userId: evaluation.userId },
      ...evaluation.evidence === undefined ? {} : { questionExcerpt: evaluation.evidence.questionExcerpt },
      ...skill === undefined ? {} : { skill },
    }
  })
}

/**
 * @param services - the flywheel's store services.
 * @param agentId - the agent.
 * @param turns - the turns a person picked.
 * @returns a seed per turn, in the order picked.
 * @throws `invalid_request` when a turn is named twice or was never scored.
 */
export async function studioFlywheelPickedTurnSeeds(services: StudioFlywheelReviewTargetServices, agentId: string, turns: readonly { sessionId: string; turn: number }[]): Promise<FlywheelReviewTurnSeed[]> {
  const named = new Set<string>()
  const evaluations: FlywheelStoredEvaluation[] = []
  for (const { sessionId, turn } of turns) {
    const name = JSON.stringify([sessionId, turn])
    if (named.has(name)) throw new StudioApiError('invalid_request', `turn ${String(turn)} of session ${sessionId} is named twice`)
    named.add(name)
    const evaluation = await services.store.readEvaluation({ agentId, sessionId, turn })
    if (evaluation === undefined) throw new StudioApiError('invalid_request', `turn ${String(turn)} of session ${sessionId} was never scored, so it cannot be reviewed`)
    evaluations.push(evaluation)
  }
  return seedsOf(services, agentId, evaluations)
}

/**
 * @param services - the flywheel's store services.
 * @param agentId - the agent.
 * @param day - a day of the agent's.
 * @param filter - the conditions the turns meet.
 * @param limit - the most turns.
 * @returns a seed per judged turn of the day that matches, the lowest score first.
 */
export async function studioFlywheelFilteredTurnSeeds(services: StudioFlywheelReviewTargetServices, agentId: string, day: string, filter: FlywheelTurnFilter, limit: number): Promise<FlywheelReviewTurnSeed[]> {
  const { evaluations } = await services.store.listEvaluations({ agentId, days: { fromDay: day, toDay: day }, filter, order: 'score', limit, withEvidence: true })
  return seedsOf(services, agentId, evaluations)
}

/**
 * @param services - the flywheel's store services.
 * @param agentId - the agent.
 * @param since - when the earliest of the fixes was made (epoch ms).
 * @returns a seed per judged turn asked at or after it, the lowest score first, at most what a review holds.
 */
export async function studioFlywheelRecheckTurnSeeds(services: StudioFlywheelReviewTargetServices, agentId: string, since: number): Promise<FlywheelReviewTurnSeed[]> {
  const { evaluations } = await services.store.listEvaluations({ agentId, since, order: 'score', limit: FLYWHEEL_REVIEW_MAX_TURNS, withEvidence: true })
  return seedsOf(services, agentId, evaluations)
}

/**
 * @param services - the flywheel's store services.
 * @param agentId - the agent.
 * @param seeds - turns a review would hold.
 * @returns the seeds without the turns whose latest review turn a person confirmed or rejected.
 */
export async function undecidedStudioFlywheelTurnSeeds({ issues }: StudioFlywheelReviewTargetServices, agentId: string, seeds: readonly FlywheelReviewTurnSeed[]): Promise<FlywheelReviewTurnSeed[]> {
  const decided = new Set<string>()
  for (const sessionId of new Set(seeds.map(seed => seed.sessionId))) {
    const latest = await issues.list({ agentId, sessionId, latestPerTurn: true, limit: EVERY_TURN_OF_A_SESSION })
    for (const issue of latest.issues) {
      if (issue.confirmState !== 'pending') decided.add(JSON.stringify([issue.sessionId, issue.turn]))
    }
  }
  return seeds.filter(seed => !decided.has(JSON.stringify([seed.sessionId, seed.turn])))
}
