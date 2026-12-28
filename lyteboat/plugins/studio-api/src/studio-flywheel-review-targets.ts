/**
 * The turns a deep review is started with, each read from its automatic
 * evaluation: the turns a person picked, the lowest-scored turns of one day
 * that a filter matches, or, for a recheck, the lowest-scored turns asked
 * since a fix. A turn that was never scored cannot be picked. Before a
 * review is created, the turns whose latest review turn a person already
 * confirmed or rejected are left out: a person's decision is not asked for
 * twice. The turns a filter's review takes are chosen in one place, which the
 * list that previews such a review reads too.
 * @module @lyteboat/studio-api/studio-flywheel-review-targets
 */

import type { FlywheelStoredEvaluation, FlywheelTurnFilter } from '@lyteboat/contracts/flywheel'
import type { FlywheelEvaluationPage } from '@lyteboat/flywheel-store'
import type { FlywheelReviewTurnSeed } from '@lyteboat/flywheel-store/reviews'
import { StudioApiError } from './studio-api-router.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelReviewTargetServices = Pick<StudioFlywheelServices, 'store' | 'agents' | 'issues'>

/** The review turns of a whole session, however many. */
const EVERY_TURN_OF_A_SESSION = Number.MAX_SAFE_INTEGER

/**
 * @param services - the flywheel's store services.
 * @param agentId - the agent.
 * @param evaluations - the evaluations of the turns a review takes.
 * @returns each evaluation as the seed of a review turn, in the same order; its skill is the one its primary capability stands for.
 */
export async function studioFlywheelReviewTurnSeedsOf({ agents }: StudioFlywheelReviewTargetServices, agentId: string, evaluations: readonly FlywheelStoredEvaluation[]): Promise<FlywheelReviewTurnSeed[]> {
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
  return studioFlywheelReviewTurnSeedsOf(services, agentId, evaluations)
}

/**
 * The turns a review of one day's filter takes: the judged turns of the day
 * that match, the lowest score first, cut to the limit, and then without
 * those a person already decided about, so a review may hold fewer turns
 * than the limit.
 * @param services - the flywheel's store services.
 * @param agentId - the agent.
 * @param day - a day of the agent's.
 * @param filter - the conditions the turns meet.
 * @param limit - the most turns.
 * @returns the evaluations of the turns taken, in the review's order, each with its latest judged review turn, and how many turns the limit let through before the decided ones were left out.
 */
export async function studioFlywheelFilteredReviewTurns(services: StudioFlywheelReviewTargetServices, agentId: string, day: string, filter: FlywheelTurnFilter, limit: number): Promise<{ matched: number; evaluations: FlywheelEvaluationPage['evaluations'] }> {
  const { evaluations } = await services.store.listEvaluations({ agentId, days: { fromDay: day, toDay: day }, filter, order: 'score', limit, withEvidence: true, withReviews: true })
  return { matched: evaluations.length, evaluations: await undecidedStudioFlywheelTurns(services, agentId, evaluations) }
}

/**
 * @param services - the flywheel's store services.
 * @param agentId - the agent.
 * @param since - when the earliest of the fixes was made (epoch ms).
 * @param limit - the most turns a review holds.
 * @returns a seed per judged turn asked at or after it, the lowest score first, at most `limit`.
 */
export async function studioFlywheelRecheckTurnSeeds(services: StudioFlywheelReviewTargetServices, agentId: string, since: number, limit: number): Promise<FlywheelReviewTurnSeed[]> {
  const { evaluations } = await services.store.listEvaluations({ agentId, since, order: 'score', limit, withEvidence: true })
  return studioFlywheelReviewTurnSeedsOf(services, agentId, evaluations)
}

/**
 * @param services - the flywheel's store services.
 * @param agentId - the agent.
 * @param seeds - turns a review would hold, as seeds or as evaluations.
 * @returns the same without the turns whose latest review turn a person confirmed or rejected.
 */
export async function undecidedStudioFlywheelTurns<Turn extends { sessionId: string; turn: number }>({ issues }: StudioFlywheelReviewTargetServices, agentId: string, seeds: readonly Turn[]): Promise<Turn[]> {
  const decided = new Set<string>()
  for (const sessionId of new Set(seeds.map(seed => seed.sessionId))) {
    const latest = await issues.list({ agentId, sessionId, latestPerTurn: true, limit: EVERY_TURN_OF_A_SESSION })
    for (const issue of latest.issues) {
      if (issue.confirmState !== 'pending') decided.add(JSON.stringify([issue.sessionId, issue.turn]))
    }
  }
  return seeds.filter(seed => !decided.has(JSON.stringify([seed.sessionId, seed.turn])))
}
