/**
 * How a turn counts for the Studio: whether it is errored, unfinished, or
 * intercepted, from its outcome kind and its tool calls. This is the only
 * place the rule is written; the session index filters stored sessions by it,
 * and the figures drawn from turn metrics read it through
 * `ctx.sessionIndex.turnStatusOf`. dsh's `skill` tool does not count: a skill
 * load is routing, and turn metrics leave it out, so counting it here would
 * list sessions the figures do not count.
 * @module @lyteboat/session-index/session-turn-status
 */

import type { LyteboatTurnOutcome, LyteboatTurnOutcomeKind } from '@lyteboat/contracts'

/** What a turn's status is read from; a turn's metric line has both. */
export interface SessionTurnFacts {
  outcome: LyteboatTurnOutcomeKind
  tools: readonly { name: string; isError: boolean }[]
}

/** How a turn counts; the words mean what `StudioAgentRunFigures` says. */
export interface SessionTurnStatus {
  errored: boolean
  unfinished: boolean
  intercepted: boolean
}

/** One ended turn a session can be filtered by. */
export type SessionTurn = SessionTurnStatus & { startedAt: number }

/** dsh's tool that loads a skill. */
export const SKILL_LOAD_TOOL = 'skill'

const STATUS_OF_OUTCOME: Readonly<Record<LyteboatTurnOutcomeKind, { unfinished: boolean; intercepted: boolean }>> = {
  completed: { unfinished: false, intercepted: false },
  tool_stopped: { unfinished: false, intercepted: false },
  errored: { unfinished: true, intercepted: false },
  stopped_by_limit: { unfinished: true, intercepted: false },
  rejected: { unfinished: false, intercepted: true },
  aborted: { unfinished: false, intercepted: true },
}

/** How one ended turn counts. */
export function sessionTurnStatusOf({ outcome, tools }: SessionTurnFacts): SessionTurnStatus {
  const { unfinished, intercepted } = STATUS_OF_OUTCOME[outcome]
  return { errored: unfinished || tools.some(tool => tool.isError && tool.name !== SKILL_LOAD_TOOL), unfinished, intercepted }
}

/** A session's ended turns, imported history left out, as its turn outcomes tell them. */
export function sessionTurnsOf(outcomes: readonly LyteboatTurnOutcome[]): SessionTurn[] {
  return outcomes.flatMap(({ kind, imported, startedAt, tools }) => kind === undefined || imported ? [] : [{ startedAt, ...sessionTurnStatusOf({ outcome: kind, tools }) }])
}
