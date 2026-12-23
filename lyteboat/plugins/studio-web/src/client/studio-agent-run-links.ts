/**
 * The days an agent's overview covers, and the pages its figures lead to: the
 * sessions of the same stretch of time, a skill, a tool.
 * @module @lyteboat/studio-web/client/studio-agent-run-links
 */

import type { STUDIO_AGENT_RUN_MAX_DAYS, StudioAgentRunBucket, StudioAgentRunOverview, StudioSessionTurnStatus } from '@lyteboat/contracts/studio'
import { studioDayRangeIn, studioRecentDays, studioSpanDays, type StudioDayRange } from './studio-days.ts'
import { studioSessionListSearch } from './studio-session-filter-conditions.ts'

const DEFAULT_DAYS = 7
/** The contract's constant, spelled again: importing it as a value would bundle the contract's schemas. */
const MAX_DAYS: typeof STUDIO_AGENT_RUN_MAX_DAYS = 30

/** Where the sections link to. */
export interface StudioAgentRunLinks {
  sessions: string
  erroredSessions: string
  interceptedSessions: string
  skills: string
  skill(name: string): string
  tools: string
  tool(name: string): string
}

/** The days the URL asks for, else the last 7; of a range over 30 days, the last 30. */
export function studioAgentRunDaysIn(params: URLSearchParams, today: string): StudioDayRange {
  const asked = studioDayRangeIn(params, today) ?? studioRecentDays(today, DEFAULT_DAYS)
  return studioSpanDays(asked) > MAX_DAYS ? studioRecentDays(asked.toDay, MAX_DAYS) : asked
}

/** The sessions of the buckets from one to another, with those turns only when `only` is given; all of them without buckets. */
export function studioRunSessionsPath(agentPath: string, from: StudioAgentRunBucket | undefined, to: StudioAgentRunBucket | undefined, only?: StudioSessionTurnStatus): string {
  if (from === undefined || to === undefined) return `${agentPath}/sessions`
  return `${agentPath}/sessions?${studioSessionListSearch({ since: from.startedAt, until: to.endedAt - 1 }, only)}`
}

/** The links of the sections for the range they cover. */
export function studioAgentRunLinks(agentPath: string, { buckets }: StudioAgentRunOverview): StudioAgentRunLinks {
  const sessions = (only?: StudioSessionTurnStatus): string => studioRunSessionsPath(agentPath, buckets[0], buckets.at(-1), only)
  return {
    sessions: sessions(),
    erroredSessions: sessions('errored'),
    interceptedSessions: sessions('intercepted'),
    skills: `${agentPath}/skills`,
    skill: name => `${agentPath}/skills?${new URLSearchParams({ skill: name }).toString()}`,
    tools: `${agentPath}/tools`,
    tool: name => `${agentPath}/tools?${new URLSearchParams({ tool: name }).toString()}`,
  }
}
