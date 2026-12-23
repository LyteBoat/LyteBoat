/**
 * Every agent's turns by the skill that handled them, and the tool that keeps
 * failing in each skill's turns, from serve's turn metrics.
 * @module @lyteboat/studio-api/studio-fleet-overview
 */

import type { LyteboatTurnMetric } from '@lyteboat/contracts'
import type { StudioFleetAgentTurns, StudioFleetSkillTurns, StudioFleetToolErrors } from '@lyteboat/contracts/studio'
import { studioNameOrder } from './studio-agent-runs.ts'

/** A tool is named once it failed this often in a skill's turns. */
const FLEET_TOOL_ERROR_MIN = 5

/** The tool that failed most often, the first by name among equals; none below the minimum. */
function worstTool(turns: readonly LyteboatTurnMetric[]): StudioFleetToolErrors | undefined {
  const tools = new Map<string, StudioFleetToolErrors>()
  for (const { name, isError } of turns.flatMap(turn => turn.tools)) {
    const { callCount, errorCount } = tools.get(name) ?? { callCount: 0, errorCount: 0 }
    tools.set(name, { toolName: name, callCount: callCount + 1, errorCount: errorCount + (isError ? 1 : 0) })
  }
  return [...tools.values()]
    .filter(tool => tool.errorCount >= FLEET_TOOL_ERROR_MIN)
    .sort((a, b) => b.errorCount - a.errorCount || studioNameOrder(a.toolName, b.toolName))[0]
}

function skillTurns(skillId: string | null, turns: readonly LyteboatTurnMetric[]): StudioFleetSkillTurns {
  const toolErrors = skillId === null ? undefined : worstTool(turns)
  return { skillId, turnCount: turns.length, ...toolErrors === undefined ? {} : { toolErrors } }
}

function agentTurns(agentId: string, turns: readonly LyteboatTurnMetric[]): StudioFleetAgentTurns {
  const skills = [...Map.groupBy(turns, turn => turn.activeSkill ?? null)]
    .map(([skillId, handled]) => skillTurns(skillId, handled))
    .sort((a, b) => b.turnCount - a.turnCount || studioNameOrder(a.skillId ?? '', b.skillId ?? ''))
  return { agentId, turnCount: turns.length, skills }
}

/**
 * The agents, the busiest first, then by id.
 * @param agentIds - the agents the catalog serves; one without turns is listed with none.
 * @param turns - the range's turns, of any agent.
 */
export function studioFleetAgents(agentIds: readonly string[], turns: readonly LyteboatTurnMetric[]): StudioFleetAgentTurns[] {
  const byAgent = Map.groupBy(turns, turn => turn.agentId)
  return agentIds
    .map(agentId => agentTurns(agentId, byAgent.get(agentId) ?? []))
    .sort((a, b) => b.turnCount - a.turnCount || studioNameOrder(a.agentId, b.agentId))
}
