/**
 * The scores the Studio's other pages show, for any signed-in role:
 * `flywheel/fleet-summary` (every agent's judged turns over a span of the
 * Studio's days, for the overview; reused for 30 seconds, and never across a
 * demand merge) and
 * `flywheel/agents/:id/sessions/:sid/evaluations` (one session's judged
 * turns, for the session page).
 * @module @lyteboat/studio-api/studio-flywheel-score-routes
 */

import type { FlywheelDayRange, FlywheelStoredEvaluation } from '@lyteboat/contracts/flywheel'
import { STUDIO_FLYWHEEL_SESSION_SCORES_PAGE, type StudioFlywheelFleetSummary, type StudioFlywheelSessionScores, type StudioFlywheelTurnScore } from '@lyteboat/contracts/studio-flywheel'
import type { StudioApiRoute } from './studio-api-router.ts'
import { studioWholeNumberOf } from './studio-auth-routes.ts'
import { studioFlywheelAgentOf, studioFlywheelDayRangeOf } from './studio-flywheel-query.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'
import { STUDIO_FIGURES_REUSE_MS, StudioReusedAnswers } from './studio-reused-answers.ts'

type StudioFlywheelScoreServices = Pick<StudioFlywheelServices, 'store' | 'insight' | 'agents' | 'merges'>

async function flywheelFleetSummary({ agents, insight }: StudioFlywheelScoreServices, days: FlywheelDayRange): Promise<StudioFlywheelFleetSummary> {
  const fleet = await insight.fleetSummary(days)
  const judged = new Map(fleet.agents.map(agent => [agent.agentId, agent]))
  return {
    ...days,
    userCount: fleet.userCount,
    agents: (await agents.list()).map(({ agentId, enabled }) => ({
      ...judged.get(agentId) ?? { agentId, turnCount: 0, scoreSum: 0, scoredCount: 0, lowCount: 0, newDemandCount: 0, skills: [] },
      evaluationEnabled: enabled,
      issues: null,
    })),
  }
}

function turnScoreOf(evaluation: FlywheelStoredEvaluation): StudioFlywheelTurnScore {
  const summary = evaluation.evidence?.evaluation.summary
  return {
    turn: evaluation.turn,
    score: evaluation.score,
    verdict: evaluation.verdict,
    boundary: evaluation.boundary,
    verification: evaluation.verification,
    dimensionScores: evaluation.dimensionScores,
    ...summary === undefined ? {} : { summary },
    evaluatedAt: evaluation.evaluatedAt,
  }
}

async function flywheelSessionScores({ agents, store }: StudioFlywheelScoreServices, agentId: string, sessionId: string, offset: number): Promise<StudioFlywheelSessionScores> {
  await studioFlywheelAgentOf(agents, agentId)
  const { evaluations, total } = await store.listEvaluations({ agentId, sessionId, withEvidence: true, limit: STUDIO_FLYWHEEL_SESSION_SCORES_PAGE, offset })
  return { evaluations: evaluations.map(turnScoreOf).sort((left, right) => left.turn - right.turn), total }
}

/**
 * The routes.
 * @param services - the flywheel's store services, and the demand merges made so far.
 */
export function studioFlywheelScoreRoutes(services: StudioFlywheelScoreServices): StudioApiRoute[] {
  const fleets = new StudioReusedAnswers<StudioFlywheelFleetSummary>(STUDIO_FIGURES_REUSE_MS)
  return [
    {
      method: 'GET', path: 'flywheel/fleet-summary', access: 'viewer',
      handle: (call) => {
        const days = studioFlywheelDayRangeOf(call.query)
        return fleets.get(`${days.fromDay} ${days.toDay} ${String(services.merges.total())}`, () => flywheelFleetSummary(services, days))
      },
    },
    {
      method: 'GET', path: 'flywheel/agents/:id/sessions/:sid/evaluations', access: 'viewer',
      handle: call => flywheelSessionScores(services, call.params['id'] ?? '', call.params['sid'] ?? '', studioWholeNumberOf(call.query, 'offset', 0, Number.MAX_SAFE_INTEGER)),
    },
  ]
}
