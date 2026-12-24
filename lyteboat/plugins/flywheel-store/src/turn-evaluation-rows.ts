/**
 * A judged turn's rows: how a judging is written (the narrow evaluation row,
 * its long text, and the session's prior capabilities and clarification
 * outcomes, which depend on the turns around it), and how the rows read back.
 * @module @lyteboat/flywheel-store/turn-evaluation-rows
 */

import { createHash } from 'node:crypto'
import type { Kysely } from 'kysely'
import { z } from 'zod'
import { LYTEBOAT_TURN_OUTCOME_KINDS } from '@lyteboat/contracts'
import { FLYWHEEL_ATTRIBUTIONS, FLYWHEEL_BOUNDARIES, FLYWHEEL_VERDICTS, FLYWHEEL_VERIFICATIONS, flywheelTurnEvaluationSchema } from '@lyteboat/contracts/flywheel'
import type { FlywheelEvaluationRecord, FlywheelStoredEvaluation, FlywheelTurnJudging, FlywheelTurnRef } from '@lyteboat/contracts/flywheel'
import type { DatasourceSql } from '@lyteboat/datasource-sql'
import { ensureFlywheelCandidate, FlywheelCapabilityDirectory, readFlywheelCapabilityRows } from './capability-rows.ts'
import { assertFlywheelTextFits } from './flywheel-column-lengths.ts'
import { flywheelDayOf } from './flywheel-day.ts'
import type { FlywheelTables, FlywheelTurnEvaluationsTable, FlywheelTurnEvidenceTable } from './flywheel-tables.ts'

/** A turn that ended one of these ways answered its user; any other left the question open. */
const ANSWERED_OUTCOMES: ReadonlySet<string> = new Set(['completed', 'tool_stopped'])

const outcomeSchema = z.enum(LYTEBOAT_TURN_OUTCOME_KINDS)
const verdictSchema = z.enum(FLYWHEEL_VERDICTS)
const boundarySchema = z.enum(FLYWHEEL_BOUNDARIES)
const verificationSchema = z.enum(FLYWHEEL_VERIFICATIONS)
const attributionsSchema = z.array(z.enum(FLYWHEEL_ATTRIBUTIONS))
const rawOutputsSchema = z.array(z.string())
const cutsSchema: z.ZodType<FlywheelTurnJudging['cuts']> = z.array(z.object({ part: z.string(), hadChars: z.number(), keptChars: z.number() }))

/**
 * @param turn - a turn.
 * @returns the id of its evaluation; the same through every re-judging.
 */
export function flywheelEvaluationId(turn: FlywheelTurnRef): string {
  return createHash('sha256').update(JSON.stringify([turn.agentId, turn.sessionId, turn.turn])).digest('hex').slice(0, 32)
}

/**
 * Write one judged turn in the caller's transaction: the evaluation row in
 * place of the turn's earlier one, its long text, the candidate its new
 * demand counts under, and the session's prior capabilities and clarification
 * outcomes.
 * @param trx - the transaction.
 * @param datasource - the datasource.
 * @param record - the turn and its judging.
 * @param stored - when it is stored, and the time zone its day is cut in.
 */
export async function writeFlywheelEvaluation(trx: Kysely<FlywheelTables>, datasource: DatasourceSql, record: FlywheelEvaluationRecord, stored: { now: number; timeZone: string }): Promise<void> {
  const { evaluation, stamp } = record.judging
  const id = flywheelEvaluationId(record)
  const candidate = evaluation.newDemand === undefined ? undefined : await ensureFlywheelCandidate(trx, datasource, record.agentId, evaluation.newDemand, stored.now)
  const capabilities = new FlywheelCapabilityDirectory(await readFlywheelCapabilityRows(trx, record.agentId))
  const earlier = await trx.selectFrom('flywheel_turn_evaluations').select('revision').where('id', '=', id).executeTakeFirst()
  const row: FlywheelTurnEvaluationsTable = {
    id,
    agent_id: record.agentId,
    session_id: record.sessionId,
    turn: record.turn,
    user_id: record.userId ?? null,
    day: flywheelDayOf(record.askedAt, stored.timeZone),
    asked_at: record.askedAt,
    trace_id: record.traceId ?? null,
    outcome: record.outcome,
    first_turn: record.firstTurn ? 1 : 0,
    capability_id: capabilities.idOfName(evaluation.capabilities[0]?.capability) ?? null,
    prior_capability_id: null,
    score_task_resolution: evaluation.dimensionScores.task_resolution ?? null,
    score_groundedness: evaluation.dimensionScores.groundedness ?? null,
    score_skill_match: evaluation.dimensionScores.skill_match ?? null,
    score_skill_compliance: evaluation.dimensionScores.skill_compliance ?? null,
    score: evaluation.score,
    verdict: evaluation.verdict,
    boundary: evaluation.boundary,
    verification: evaluation.verification,
    attributions: JSON.stringify([...new Set(evaluation.attributions.map(attribution => attribution.category))]),
    clarification: evaluation.clarification === undefined ? 0 : 1,
    clarification_capability_id: capabilities.idOfName(evaluation.clarification?.capability) ?? null,
    clarification_resolved: null,
    new_demand_capability_id: candidate === undefined ? null : capabilities.canonicalId(candidate.capability_id),
    context_lost: evaluation.contextLoss === undefined ? 0 : 1,
    handoff: evaluation.handoff ?? null,
    model: stamp.model,
    rubric_version: stamp.rubricVersion,
    prompt_version: stamp.promptVersion,
    revision: (earlier?.revision ?? 0) + 1,
    evaluated_at: stored.now,
  }
  assertFlywheelTextFits('flywheel_turn_evaluations', row)
  await trx.deleteFrom('flywheel_turn_evaluations').where('id', '=', id).execute()
  await trx.insertInto('flywheel_turn_evaluations').values(row).execute()
  await trx.deleteFrom('flywheel_turn_evidence').where('evaluation_id', '=', id).execute()
  await trx.insertInto('flywheel_turn_evidence').values({
    evaluation_id: id,
    evaluated_at: stored.now,
    question_excerpt: record.questionExcerpt,
    evaluation: JSON.stringify(evaluation),
    raw_outputs: JSON.stringify(record.judging.rawOutputs),
    cuts: JSON.stringify(record.judging.cuts),
  }).execute()
  await relinkFlywheelSession(trx, record.agentId, record.sessionId)
}

/**
 * Set, for every judged turn of a session, what depends on its neighbours:
 * the prior capability (the primary capability of the nearest earlier judged
 * turn that has one) and whether its clarification was resolved (by the first
 * later judged turn: it answered, asked nothing back, and lost no context).
 * Reading the whole session makes the outcome the same whatever order its
 * turns were judged in.
 */
async function relinkFlywheelSession(trx: Kysely<FlywheelTables>, agentId: string, sessionId: string): Promise<void> {
  const turns = await trx.selectFrom('flywheel_turn_evaluations')
    .select(['id', 'capability_id', 'prior_capability_id', 'outcome', 'clarification', 'clarification_resolved', 'context_lost'])
    .where('agent_id', '=', agentId)
    .where('session_id', '=', sessionId)
    .orderBy('turn')
    .execute()
  let priorCapabilityId: string | null = null
  for (const [index, turn] of turns.entries()) {
    const next = turns[index + 1]
    const resolved = turn.clarification === 0 || next === undefined
      ? null
      : ANSWERED_OUTCOMES.has(next.outcome) && next.clarification === 0 && next.context_lost === 0 ? 1 : 0
    if (turn.prior_capability_id !== priorCapabilityId || turn.clarification_resolved !== resolved) {
      await trx.updateTable('flywheel_turn_evaluations').set({ prior_capability_id: priorCapabilityId, clarification_resolved: resolved }).where('id', '=', turn.id).execute()
    }
    priorCapabilityId = turn.capability_id ?? priorCapabilityId
  }
}

/**
 * @param row - an evaluation's row.
 * @param evidence - its long text, when it was read and is still kept.
 * @returns the stored evaluation.
 * @throws when a column holds what this build's schemas do not know.
 */
export function storedFlywheelEvaluationOf(row: FlywheelTurnEvaluationsTable, evidence?: FlywheelTurnEvidenceTable): FlywheelStoredEvaluation {
  return {
    agentId: row.agent_id,
    sessionId: row.session_id,
    turn: row.turn,
    evaluationId: row.id,
    ...(row.user_id === null ? {} : { userId: row.user_id }),
    day: row.day,
    askedAt: row.asked_at,
    ...(row.trace_id === null ? {} : { traceId: row.trace_id }),
    outcome: outcomeSchema.parse(row.outcome),
    firstTurn: row.first_turn === 1,
    ...(row.capability_id === null ? {} : { capabilityId: row.capability_id }),
    ...(row.prior_capability_id === null ? {} : { priorCapabilityId: row.prior_capability_id }),
    dimensionScores: {
      ...(row.score_task_resolution === null ? {} : { task_resolution: row.score_task_resolution }),
      ...(row.score_groundedness === null ? {} : { groundedness: row.score_groundedness }),
      ...(row.score_skill_match === null ? {} : { skill_match: row.score_skill_match }),
      ...(row.score_skill_compliance === null ? {} : { skill_compliance: row.score_skill_compliance }),
    },
    score: row.score,
    verdict: verdictSchema.parse(row.verdict),
    boundary: boundarySchema.parse(row.boundary),
    verification: verificationSchema.parse(row.verification),
    attributions: attributionsSchema.parse(JSON.parse(row.attributions)),
    ...(row.clarification === 0
      ? {}
      : {
          clarification: {
            ...(row.clarification_capability_id === null ? {} : { capabilityId: row.clarification_capability_id }),
            ...(row.clarification_resolved === null ? {} : { resolved: row.clarification_resolved === 1 }),
          },
        }),
    ...(row.new_demand_capability_id === null ? {} : { newDemandCapabilityId: row.new_demand_capability_id }),
    contextLost: row.context_lost === 1,
    ...(row.handoff === null ? {} : { handoff: row.handoff }),
    stamp: { model: row.model, rubricVersion: row.rubric_version, promptVersion: row.prompt_version },
    revision: row.revision,
    evaluatedAt: row.evaluated_at,
    ...(evidence === undefined
      ? {}
      : {
          evidence: {
            questionExcerpt: evidence.question_excerpt,
            evaluation: flywheelTurnEvaluationSchema.parse(JSON.parse(evidence.evaluation)),
            rawOutputs: rawOutputsSchema.parse(JSON.parse(evidence.raw_outputs)),
            cuts: cutsSchema.parse(JSON.parse(evidence.cuts)),
          },
        }),
  }
}
