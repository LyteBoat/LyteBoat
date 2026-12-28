/**
 * The turned-away turns of a span: what kind each is, a few of the questions
 * of each kind, and where the turns that were handed off were sent.
 * @module @lyteboat/flywheel-store/insight-rejections
 */

import type { Kysely } from 'kysely'
import type { FlywheelInsightHandoffs, FlywheelInsightRejections } from '@lyteboat/contracts/flywheel'
import type { FlywheelTables } from './flywheel-tables.ts'
import { compareFlywheelText } from './insight-text-order.ts'
import type { FlywheelInsightTurn } from './insight-turn-rows.ts'

const SAMPLES_PER_KIND = 5

type FlywheelRejectionKind = 'misdispatch' | 'normalSwitch' | 'falseRejection'

function flywheelRejectionKindOf(turn: FlywheelInsightTurn): FlywheelRejectionKind {
  if (turn.boundary === 'false_rejection') return 'falseRejection'
  return turn.firstTurn ? 'misdispatch' : 'normalSwitch'
}

/**
 * @param db - the handle.
 * @param turns - the span's judged turns.
 * @returns the turned-away turns by kind, each kind with the question excerpts of its five newest turns that are still kept and not empty.
 */
export async function readFlywheelInsightRejections(db: Kysely<FlywheelTables>, turns: readonly FlywheelInsightTurn[]): Promise<FlywheelInsightRejections> {
  const rejected = turns.filter(turn => turn.rejected)
    .sort((a, b) => b.askedAt - a.askedAt || compareFlywheelText(a.sessionId, b.sessionId) || b.turn - a.turn)
  const byKind: Record<FlywheelRejectionKind, FlywheelInsightTurn[]> = { misdispatch: [], normalSwitch: [], falseRejection: [] }
  for (const turn of rejected) byKind[flywheelRejectionKindOf(turn)].push(turn)
  const sampled = Object.values(byKind).flatMap(kind => kind.slice(0, SAMPLES_PER_KIND).map(turn => turn.evaluationId))
  const excerpts = new Map<string, string>()
  // No dialect agrees on an empty `in ()`.
  if (sampled.length > 0) {
    const kept = await db.selectFrom('flywheel_turn_evidence').select(['evaluation_id', 'question_excerpt']).where('evaluation_id', 'in', sampled).execute()
    for (const row of kept) excerpts.set(row.evaluation_id, row.question_excerpt)
  }
  const samplesOf = (kind: FlywheelRejectionKind): string[] => byKind[kind].slice(0, SAMPLES_PER_KIND)
    .map(turn => excerpts.get(turn.evaluationId) ?? '')
    .filter(excerpt => excerpt !== '')
  return {
    totalRejected: rejected.length,
    misdispatchCount: byKind.misdispatch.length,
    misdispatchSamples: samplesOf('misdispatch'),
    normalSwitchCount: byKind.normalSwitch.length,
    normalSwitchSamples: samplesOf('normalSwitch'),
    falseRejectionCount: byKind.falseRejection.length,
    falseRejectionSamples: samplesOf('falseRejection'),
    newDemandCount: rejected.filter(turn => turn.newDemandCapabilityId !== undefined).length,
  }
}

/**
 * @param turns - the span's judged turns.
 * @returns the turns that were handed off, per handoff key, the most turns first, then by key.
 */
export function flywheelInsightHandoffsOf(turns: readonly FlywheelInsightTurn[]): FlywheelInsightHandoffs {
  const counts = new Map<string, number>()
  let totalCount = 0
  for (const turn of turns) {
    if (turn.handoff === undefined) continue
    totalCount += 1
    counts.set(turn.handoff, (counts.get(turn.handoff) ?? 0) + 1)
  }
  const channels = [...counts]
    .sort(([keyA, countA], [keyB, countB]) => countB - countA || compareFlywheelText(keyA, keyB))
    .map(([key, turnCount]) => ({ key, turnCount }))
  return { totalCount, channels }
}
