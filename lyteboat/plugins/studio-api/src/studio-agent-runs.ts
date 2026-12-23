/**
 * One agent's turns over a range, from serve's turn metrics: the figures of
 * each day or hour and of the whole range, the turns of each skill, the calls
 * of each tool, and the sessions that had an errored turn. A skill or tool
 * the agent no longer has is listed when the range has turns or calls of it.
 * How a turn counts (errored, unfinished, intercepted) comes with the turn,
 * from `sessionIndex.turnStatusOf`.
 * @module @lyteboat/studio-api/studio-agent-runs
 */

import type { LyteboatTurnMetric } from '@lyteboat/contracts'
import type { StudioAgentRunFigures, StudioAgentRunOverview, StudioAgentRunSkill, StudioAgentRunTool, StudioErroredSession } from '@lyteboat/contracts/studio'
import type { SessionTurnStatus } from '@lyteboat/session-index'
import type { StudioTimeSpan } from './studio-calendar.ts'
import { studioPercentile } from './studio-percentile.ts'

/** One turn's metric line and how the turn counts. */
export type StudioAgentRunTurn = LyteboatTurnMetric & SessionTurnStatus

/** What an agent has now: the names of its skills and of the tools it reaches. */
export interface StudioAgentRunInventory {
  skills: readonly string[]
  tools: readonly string[]
}

/** The order of names in every overview list: by code point, whatever the host's locale. */
export function studioNameOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0)
}

function p95(values: readonly number[]): number | null {
  return studioPercentile(values, 0.95)
}

function figuresOf(turns: readonly StudioAgentRunTurn[]): StudioAgentRunFigures {
  const errored = turns.filter(turn => turn.errored)
  return {
    turnCount: turns.length,
    erroredCount: errored.length,
    unfinishedCount: turns.filter(turn => turn.unfinished).length,
    interceptedCount: turns.filter(turn => turn.intercepted).length,
    durationP95Ms: p95(turns.map(turn => turn.durationMs)),
    // The recorder writes the whole duration as the first content of a turn that showed none.
    firstContentP95Ms: p95(turns.filter(turn => turn.firstContentMs !== turn.durationMs).map(turn => turn.firstContentMs)),
    sessionCount: new Set(turns.map(turn => turn.sessionId)).size,
    erroredSessionCount: new Set(errored.map(turn => turn.sessionId)).size,
  }
}

function skillRows(bucketed: readonly StudioAgentRunTurn[][], skills: readonly string[]): StudioAgentRunSkill[] {
  const ids = new Set<string | null>([...skills, ...bucketed.flat().map(turn => turn.activeSkill ?? null)])
  // Turns without a skill are a row beside the skills', not a section of their own.
  if ([...ids].every(id => id === null)) return []
  return [...ids]
    .map((skillId): StudioAgentRunSkill => {
      const handled = bucketed.map(turns => turns.filter(turn => (turn.activeSkill ?? null) === skillId))
      return {
        skillId,
        exists: skillId !== null && skills.includes(skillId),
        turnCounts: handled.map(turns => turns.length),
        erroredCounts: handled.map(turns => turns.filter(turn => turn.errored).length),
        durationP95Ms: p95(handled.flat().map(turn => turn.durationMs)),
      }
    })
    .sort((a, b) => Number(a.skillId === null) - Number(b.skillId === null)
      || sum(b.erroredCounts) - sum(a.erroredCounts)
      || sum(b.turnCounts) - sum(a.turnCounts)
      || studioNameOrder(a.skillId ?? '', b.skillId ?? ''))
}

function toolRows(bucketed: readonly StudioAgentRunTurn[][], tools: readonly string[]): StudioAgentRunTool[] {
  const bucketCalls = bucketed.map(turns => turns.flatMap(turn => turn.tools))
  return [...new Set([...tools, ...bucketCalls.flat().map(call => call.name)])]
    .map((name): StudioAgentRunTool => {
      const calls = bucketCalls.map(bucket => bucket.filter(call => call.name === name))
      const durations = calls.flat().flatMap(call => call.durationMs ?? [])
      return {
        name,
        exists: tools.includes(name),
        callCounts: calls.map(bucket => bucket.length),
        errorCounts: calls.map(bucket => bucket.filter(call => call.isError).length),
        averageDurationMs: durations.length === 0 ? null : Math.round(sum(durations) / durations.length),
      }
    })
    .sort((a, b) => sum(b.errorCounts) - sum(a.errorCounts) || sum(b.callCounts) - sum(a.callCounts) || studioNameOrder(a.name, b.name))
}

/**
 * The agent's overview.
 * @param turns - the agent's turns in the range.
 * @param bucketUnit - what one span is.
 * @param spans - the buckets, which cover the range.
 * @param inventory - what the agent has now.
 */
export function studioAgentRunOverview(turns: readonly StudioAgentRunTurn[], bucketUnit: StudioAgentRunOverview['bucketUnit'], spans: readonly StudioTimeSpan[], inventory: StudioAgentRunInventory): StudioAgentRunOverview {
  const bucketed = spans.map(span => turns.filter(turn => turn.startedAt >= span.startedAt && turn.startedAt < span.endedAt))
  const owners = turns.flatMap(({ owner }) => owner === undefined ? [] : [`${owner.kind}:${owner.id}`])
  return {
    bucketUnit,
    buckets: spans.map((span, index) => ({ ...span, ...figuresOf(bucketed[index] ?? []) })),
    totals: { ...figuresOf(turns), userCount: new Set(owners).size },
    skills: skillRows(bucketed, inventory.skills),
    tools: toolRows(bucketed, inventory.tools),
  }
}

/**
 * The sessions with an errored turn, each by its latest one, the latest first.
 * @param turns - the agent's turns in the range.
 */
export function studioErroredSessions(turns: readonly StudioAgentRunTurn[], limit: number): StudioErroredSession[] {
  const latest = new Map<string, StudioAgentRunTurn>()
  for (const turn of turns) {
    if (turn.errored && turn.startedAt >= (latest.get(turn.sessionId)?.startedAt ?? 0)) latest.set(turn.sessionId, turn)
  }
  return [...latest.values()]
    .sort((a, b) => b.startedAt - a.startedAt || studioNameOrder(a.sessionId, b.sessionId))
    .slice(0, limit)
    .map(({ sessionId, owner, startedAt, unfinished, tools }) => {
      const failedTool = tools.find(tool => tool.isError)?.name
      return { sessionId, ...owner === undefined ? {} : { owner }, erroredAt: startedAt, unfinished, ...failedTool === undefined ? {} : { failedTool } }
    })
}
