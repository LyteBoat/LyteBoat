/**
 * How a judged turn becomes the record the store keeps: the turn's facts come
 * from its material, the question is kept as an excerpt.
 * @module @lyteboat/flywheel-worker/evaluation-record
 */

import type { FlywheelEvaluationRecord, FlywheelTurnJudging, FlywheelTurnMaterial } from '@lyteboat/contracts/flywheel'

/**
 * @param material - the turn as it was read from the session log.
 * @param judging - the judge's judging of it.
 * @param questionExcerptChars - how much of the question is kept, in characters.
 * @returns the record to store.
 */
export function flywheelEvaluationRecordOf(material: FlywheelTurnMaterial, judging: FlywheelTurnJudging, questionExcerptChars: number): FlywheelEvaluationRecord {
  const { agentId, sessionId, turn, owner, traceId } = material
  return {
    agentId, sessionId, turn,
    ...owner === undefined ? {} : { userId: owner.id },
    askedAt: material.startedAt,
    ...traceId === undefined ? {} : { traceId },
    outcome: material.outcome,
    firstTurn: material.turnIndex === 1,
    // By code point: a cut inside a surrogate pair would store half a character.
    questionExcerpt: Array.from(material.question).slice(0, questionExcerptChars).join(''),
    judging,
  }
}
