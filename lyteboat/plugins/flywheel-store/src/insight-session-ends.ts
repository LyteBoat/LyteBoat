/**
 * What the sessions of a span started with and how they ended, read from
 * each session's first and last judged turn of the span. Every session is
 * placed once in each, with or without a capability.
 * @module @lyteboat/flywheel-store/insight-session-ends
 */

import { FLYWHEEL_GOOD_MIN_SCORE, FLYWHEEL_LOW_SCORE_BELOW, FLYWHEEL_SESSION_ENDINGS } from '@lyteboat/contracts/flywheel'
import type { FlywheelInsightEntryShare, FlywheelInsightExitShare, FlywheelSessionEnding } from '@lyteboat/contracts/flywheel'
import type { FlywheelInsightCapabilityIndex } from './insight-capability-index.ts'
import { compareFlywheelText } from './insight-text-order.ts'
import { flywheelInsightSessionsOf, type FlywheelInsightTurn } from './insight-turn-rows.ts'

const TOP_ENTRIES = 6

/** What one session started with. */
type FlywheelEntry = { kind: 'capability'; capabilityId: string } | { kind: Exclude<FlywheelInsightEntryShare['kind'], 'capability'> }

/** The order ties list the kinds in: the ones that are no capability first. */
const ENTRY_KIND_ORDER: readonly FlywheelEntry['kind'][] = ['rejected', 'new_demand', 'other', 'capability']

/** A turn turned away that no judge found wrongly turned away. */
function isFlywheelTurnRightlyRejected(turn: FlywheelInsightTurn): boolean {
  return turn.rejected && turn.boundary !== 'false_rejection'
}

function flywheelEntryOf(turn: FlywheelInsightTurn, capabilities: FlywheelInsightCapabilityIndex): FlywheelEntry {
  if (isFlywheelTurnRightlyRejected(turn)) return { kind: 'rejected' }
  if (turn.capabilityId !== undefined && capabilities.isBuilt(turn.capabilityId)) return { kind: 'capability', capabilityId: turn.capabilityId }
  return { kind: turn.newDemandCapabilityId === undefined ? 'other' : 'new_demand' }
}

/** @returns what names an entry among the entries: its kind, and its capability when it is one. */
function flywheelEntryKeyOf(entry: FlywheelEntry): string {
  return entry.kind === 'capability' ? `capability:${entry.capabilityId}` : entry.kind
}

function flywheelEndingOf(turn: FlywheelInsightTurn): FlywheelSessionEnding {
  if (isFlywheelTurnRightlyRejected(turn)) return turn.firstTurn ? 'first_turn_rejected' : 'rejected'
  if (turn.boundary === 'false_rejection') return 'false_rejection'
  if (turn.boundary === 'boundary_violation') return 'boundary_violation'
  if (turn.runError) return 'run_error'
  if (turn.clarificationUnanswered) return 'clarification_unanswered'
  if (turn.score === null) return 'unscored'
  if (turn.score >= FLYWHEEL_GOOD_MIN_SCORE) return 'high_score'
  return turn.score < FLYWHEEL_LOW_SCORE_BELOW ? 'low_score' : 'fair_score'
}

/**
 * @param turns - the span's judged turns, each session's together and in turn order.
 * @param capabilities - the agent's capabilities.
 * @returns the six ways the most sessions started; ties list a kind that is no capability first, then the capabilities by id.
 */
export function flywheelInsightEntriesOf(turns: readonly FlywheelInsightTurn[], capabilities: FlywheelInsightCapabilityIndex): FlywheelInsightEntryShare[] {
  const sessions = flywheelInsightSessionsOf(turns)
  const tallies = new Map<string, { entry: FlywheelEntry; count: number }>()
  for (const session of sessions) {
    const first = session[0]
    if (first === undefined) continue
    const entry = flywheelEntryOf(first, capabilities)
    const entryKey = flywheelEntryKeyOf(entry)
    const tally = tallies.get(entryKey) ?? { entry, count: 0 }
    tallies.set(entryKey, tally)
    tally.count += 1
  }
  return [...tallies]
    .sort(([keyA, a], [keyB, b]) => b.count - a.count || ENTRY_KIND_ORDER.indexOf(a.entry.kind) - ENTRY_KIND_ORDER.indexOf(b.entry.kind) || compareFlywheelText(keyA, keyB))
    .slice(0, TOP_ENTRIES)
    .map(([, { entry, count }]): FlywheelInsightEntryShare => {
      const share = count / sessions.length
      return entry.kind === 'capability' ? { ...entry, name: capabilities.nameOf(entry.capabilityId), count, share } : { kind: entry.kind, count, share }
    })
}

/**
 * @param turns - the span's judged turns, each session's together and in turn order.
 * @returns how the sessions ended, the most sessions first, ties in the order of the endings; an ending no session has is left out.
 */
export function flywheelInsightExitsOf(turns: readonly FlywheelInsightTurn[]): FlywheelInsightExitShare[] {
  const sessions = flywheelInsightSessionsOf(turns)
  const counts = new Map<FlywheelSessionEnding, number>()
  for (const session of sessions) {
    const last = session.at(-1)
    if (last === undefined) continue
    const ending = flywheelEndingOf(last)
    counts.set(ending, (counts.get(ending) ?? 0) + 1)
  }
  return FLYWHEEL_SESSION_ENDINGS
    .flatMap((ending): FlywheelInsightExitShare[] => {
      const count = counts.get(ending)
      return count === undefined ? [] : [{ ending, count, share: count / sessions.length }]
    })
    .sort((a, b) => b.count - a.count)
}
