/**
 * Every agent's judged turns over a span of days, by primary capability, its
 * issues with the span as their window, and the users across the agents. The
 * evaluations are read agent by agent, since every index of their table
 * starts with the agent: a span costs its own rows, not the table's.
 * @module @lyteboat/flywheel-store/insight-fleet
 */

import type { Kysely } from 'kysely'
import type { FlywheelDayRange, FlywheelInsightFleet, FlywheelInsightFleetAgent } from '@lyteboat/contracts/flywheel'
import { flywheelDaysWindowOf } from './flywheel-day.ts'
import type { FlywheelCapabilitiesTable, FlywheelTables } from './flywheel-tables.ts'
import { FlywheelInsightCapabilityIndex } from './insight-capability-index.ts'
import { emptyFlywheelIssueFlow, readFlywheelIssueFlows } from './insight-issue-flow.ts'
import { flywheelScoreAggregates } from './insight-score-summary.ts'
import { compareFlywheelText } from './insight-text-order.ts'

type FlywheelFleetSkill = FlywheelInsightFleetAgent['skills'][number]

/** One agent's turns as they add up, its skills by capability id. */
interface FlywheelFleetAgentTally {
  agent: FlywheelInsightFleetAgent
  skills: Map<string, FlywheelFleetSkill>
}

async function readFlywheelFleetCapabilities(db: Kysely<FlywheelTables>, agentIds: readonly string[]): Promise<Map<string, FlywheelInsightCapabilityIndex>> {
  const rows = await db.selectFrom('flywheel_capabilities').selectAll().where('agent_id', 'in', agentIds).execute()
  const rowsByAgent = new Map<string, FlywheelCapabilitiesTable[]>()
  for (const row of rows) rowsByAgent.set(row.agent_id, [...(rowsByAgent.get(row.agent_id) ?? []), row])
  return new Map([...rowsByAgent].map(([agentId, agentRows]) => [agentId, new FlywheelInsightCapabilityIndex(agentRows)]))
}

/**
 * @param db - the handle.
 * @param days - the span, both days included.
 * @returns every agent the store knows that has a judged turn in the span or an issue, by id, each with its skills the most turns first and its issues, and the users across them.
 */
export async function readFlywheelInsightFleet(db: Kysely<FlywheelTables>, days: FlywheelDayRange): Promise<FlywheelInsightFleet> {
  const known = await db.selectFrom('flywheel_agents').select(['agent_id', 'time_zone']).orderBy('agent_id').execute()
  const agentIds = known.map(agent => agent.agent_id)
  // Every agent's days are cut in one time zone, the database's.
  const timeZone = known[0]?.time_zone
  // No dialect agrees on an empty `in ()`.
  if (timeZone === undefined) return { ...days, userCount: 0, agents: [] }
  const issueFlows = await readFlywheelIssueFlows(db, agentIds, flywheelDaysWindowOf(days.fromDay, days.toDay, timeZone))
  const inSpan = db.selectFrom('flywheel_turn_evaluations').where('agent_id', 'in', agentIds).where('day', '>=', days.fromDay).where('day', '<=', days.toDay)
  const groups = await inSpan
    .select(({ fn }) => [
      'agent_id',
      'capability_id',
      fn.countAll<number>().as('turns'),
      flywheelScoreAggregates.scoredCount.as('scored'),
      flywheelScoreAggregates.scoreSum.as('score_sum'),
      flywheelScoreAggregates.lowCount.as('low'),
      fn.count<number>('new_demand_capability_id').as('new_demands'),
    ])
    .groupBy(['agent_id', 'capability_id'])
    .execute()
  const { users } = await inSpan.select(({ fn }) => fn.count<number>('user_id').distinct().as('users')).executeTakeFirstOrThrow()
  const capabilitiesByAgent = await readFlywheelFleetCapabilities(db, agentIds)
  const tallies = new Map<string, FlywheelFleetAgentTally>()
  const tallyOf = (agentId: string): FlywheelFleetAgentTally => {
    const tally = tallies.get(agentId) ?? { agent: { agentId, turnCount: 0, scoreSum: 0, scoredCount: 0, lowCount: 0, newDemandCount: 0, issues: issueFlows.get(agentId) ?? emptyFlywheelIssueFlow(), skills: [] }, skills: new Map<string, FlywheelFleetSkill>() }
    tallies.set(agentId, tally)
    return tally
  }
  // An agent's open issues are shown whatever the span, so an agent with an issue is listed without a judged turn in it.
  for (const agentId of issueFlows.keys()) tallyOf(agentId)
  for (const group of groups) {
    const tally = tallyOf(group.agent_id)
    const counts = { turnCount: Number(group.turns), scoredCount: Number(group.scored), lowCount: Number(group.low ?? 0) }
    tally.agent.turnCount += counts.turnCount
    tally.agent.scoredCount += counts.scoredCount
    tally.agent.lowCount += counts.lowCount
    tally.agent.scoreSum += Number(group.score_sum ?? 0)
    tally.agent.newDemandCount += Number(group.new_demands)
    const capabilities = capabilitiesByAgent.get(group.agent_id)
    const capabilityId = capabilities?.canonicalId(group.capability_id)
    if (capabilityId === undefined) continue
    const capability = capabilities?.rowOf(capabilityId)
    const skill = tally.skills.get(capabilityId) ?? { ...(capability === undefined || capability.skill === null ? {} : { skill: capability.skill }), name: capability?.name ?? capabilityId, turnCount: 0, scoredCount: 0, lowCount: 0 }
    tally.skills.set(capabilityId, skill)
    skill.turnCount += counts.turnCount
    skill.scoredCount += counts.scoredCount
    skill.lowCount += counts.lowCount
  }
  const agents = [...tallies.values()]
    .map(({ agent, skills }): FlywheelInsightFleetAgent => ({
      ...agent,
      skills: [...skills].sort(([idA, a], [idB, b]) => b.turnCount - a.turnCount || compareFlywheelText(a.name, b.name) || compareFlywheelText(idA, idB)).map(([, skill]) => skill),
    }))
    .sort((a, b) => compareFlywheelText(a.agentId, b.agentId))
  return { ...days, userCount: Number(users), agents }
}
