/**
 * How a listing of judged turns reads its rows. Without a filter the
 * database selects, orders, and pages. With a filter the span's turns are
 * read as the statistics read them and narrowed by the statistics' rules
 * ({@link flywheelTurnFilterPredicate}), then ordered and paged here, and
 * only the page's rows are read whole: a filter's count is then the figure
 * the statistics show for the same span. Either way the count and the scores
 * are over everything that matched, not the page.
 * @module @lyteboat/flywheel-store/turn-evaluation-listing
 */

import { sql, type Kysely } from 'kysely'
import type { FlywheelTurnFilter, FlywheelTurnReviewLink } from '@lyteboat/contracts/flywheel'
import type { FlywheelTables, FlywheelTurnEvaluationsTable } from './flywheel-tables.ts'
import type { FlywheelEvaluationQuery } from './index.ts'
import { readFlywheelInsightCapabilityIndex } from './insight-capability-index.ts'
import { flywheelCountedScore, flywheelScoreAggregates } from './insight-score-summary.ts'
import { compareFlywheelText } from './insight-text-order.ts'
import { readFlywheelInsightTurns, type FlywheelInsightTurn } from './insight-turn-rows.ts'
import { flywheelTurnFilterPredicate } from './turn-filter.ts'
import { isFlywheelTurnReviewLinkWanted, readFlywheelTurnReviewLinks } from './turn-review-links.ts'

/** How much of a search text is looked for. */
const SEARCH_MAX_CHARS = 200

/** One page of evaluation rows in the listing's order, and what all that match add up to. */
interface FlywheelListedEvaluationRows {
  rows: FlywheelTurnEvaluationsTable[]
  total: number
  scored: number
  scoreSum: number
  /** The agent's review links, when narrowing by review read them. */
  reviews?: Map<string, FlywheelTurnReviewLink>
}

/** The rows the query's own fields select; a filter narrows them further. */
function evaluationRowsOf(db: Kysely<FlywheelTables>, query: FlywheelEvaluationQuery) {
  let matching = db.selectFrom('flywheel_turn_evaluations').where('agent_id', '=', query.agentId)
  if (query.since !== undefined) matching = matching.where('asked_at', '>=', query.since)
  if (query.until !== undefined) matching = matching.where('asked_at', '<', query.until)
  if (query.days !== undefined) matching = matching.where('day', '>=', query.days.fromDay).where('day', '<=', query.days.toDay)
  if (query.sessionId !== undefined) matching = matching.where('session_id', '=', query.sessionId)
  if (query.verdicts !== undefined) matching = matching.where('verdict', 'in', query.verdicts)
  if (query.capabilityId !== undefined) matching = matching.where('capability_id', '=', query.capabilityId)
  return matching
}

async function readUnfilteredEvaluationRows(db: Kysely<FlywheelTables>, query: FlywheelEvaluationQuery): Promise<FlywheelListedEvaluationRows> {
  const matching = evaluationRowsOf(db, query)
  const { total, scored, score_sum: scoreSum } = await matching
    .select(({ fn }) => [fn.countAll<number>().as('total'), flywheelScoreAggregates.scoredCount.as('scored'), flywheelScoreAggregates.scoreSum.as('score_sum')])
    .executeTakeFirstOrThrow()
  let ordered = matching.selectAll()
  // A null sorts first on some dialects and last on others, so the turns without a counting score are placed by a key of their own.
  if (query.order === 'score') ordered = ordered.orderBy(sql<number>`case when ${flywheelCountedScore} is null then 1 else 0 end`).orderBy(flywheelCountedScore)
  const rows = await ordered
    .orderBy('asked_at', 'desc').orderBy('session_id').orderBy('turn', 'desc')
    .limit(query.limit).offset(query.offset ?? 0)
    .execute()
  return { rows, total: Number(total), scored: Number(scored), scoreSum: Number(scoreSum ?? 0) }
}

/**
 * The evaluations that meet the conditions a folded turn does not carry: the
 * query's own fields, the verification state, and the search text, which is
 * looked for in the session id and in the question excerpt while that is
 * kept. `instr` compares as the columns do, case-sensitively, on every dialect.
 * @returns their ids, or undefined when no such condition is given.
 */
async function readEvaluationIdsByColumn(db: Kysely<FlywheelTables>, query: FlywheelEvaluationQuery, filter: FlywheelTurnFilter): Promise<Set<string> | undefined> {
  const { verification } = filter
  const search = filter.search === undefined ? undefined : [...filter.search].slice(0, SEARCH_MAX_CHARS).join('')
  const narrowsByColumn = [query.since, query.until, query.sessionId, query.verdicts, query.capabilityId, verification, search].some(condition => condition !== undefined)
  if (!narrowsByColumn) return undefined
  let matching = evaluationRowsOf(db, query)
  if (verification !== undefined) matching = matching.where('verification', '=', verification)
  if (search !== undefined) {
    matching = matching.where(({ eb, or, exists, selectFrom }) => or([
      eb(sql<number>`instr(${sql.ref('flywheel_turn_evaluations.session_id')}, ${search})`, '>', 0),
      exists(selectFrom('flywheel_turn_evidence').select('flywheel_turn_evidence.evaluation_id')
        .whereRef('flywheel_turn_evidence.evaluation_id', '=', 'flywheel_turn_evaluations.id')
        .where(sql<number>`instr(${sql.ref('flywheel_turn_evidence.question_excerpt')}, ${search})`, '>', 0)),
    ]))
  }
  return new Set((await matching.select('flywheel_turn_evaluations.id').execute()).map(row => row.id))
}

function compareNewestAskedFirst(a: FlywheelInsightTurn, b: FlywheelInsightTurn): number {
  return b.askedAt - a.askedAt || compareFlywheelText(a.sessionId, b.sessionId) || b.turn - a.turn
}

function compareLowestScoreFirst(a: FlywheelInsightTurn, b: FlywheelInsightTurn): number {
  if (a.score === null || b.score === null) return Number(a.score === null) - Number(b.score === null) || compareNewestAskedFirst(a, b)
  return a.score - b.score || compareNewestAskedFirst(a, b)
}

async function readFilteredEvaluationRows(db: Kysely<FlywheelTables>, query: FlywheelEvaluationQuery, filter: FlywheelTurnFilter): Promise<FlywheelListedEvaluationRows> {
  const { agentId, days } = query
  if (days === undefined) throw new Error('lyteboat flywheel store: a filter narrows the judged turns of a span of days; a listing with `filter` needs `days`')
  const capabilities = await readFlywheelInsightCapabilityIndex(db, agentId)
  let turns = (await readFlywheelInsightTurns(db, { agentId, ...days }, capabilities)).filter(flywheelTurnFilterPredicate(filter, capabilities))
  const idsByColumn = await readEvaluationIdsByColumn(db, query, filter)
  if (idsByColumn !== undefined) turns = turns.filter(turn => idsByColumn.has(turn.evaluationId))
  const { review } = filter
  const reviews = review === undefined ? undefined : await readFlywheelTurnReviewLinks(db, agentId)
  if (review !== undefined && reviews !== undefined) turns = turns.filter(turn => isFlywheelTurnReviewLinkWanted(reviews.get(turn.evaluationId), review))
  turns.sort(query.order === 'score' ? compareLowestScoreFirst : compareNewestAskedFirst)
  const offset = query.offset ?? 0
  const pageIds = turns.slice(offset, offset + query.limit).map(turn => turn.evaluationId)
  const rowsById = new Map<string, FlywheelTurnEvaluationsTable>()
  // No dialect agrees on an empty `in ()`.
  if (pageIds.length > 0) {
    for (const row of await db.selectFrom('flywheel_turn_evaluations').selectAll().where('id', 'in', pageIds).execute()) rowsById.set(row.id, row)
  }
  let scored = 0
  let scoreSum = 0
  for (const turn of turns) {
    if (turn.score === null) continue
    scored += 1
    scoreSum += turn.score
  }
  return { rows: pageIds.flatMap(id => rowsById.get(id) ?? []), total: turns.length, scored, scoreSum, ...(reviews === undefined ? {} : { reviews }) }
}

/**
 * @param db - the handle.
 * @param query - which evaluations, in which order, and which page.
 * @returns the page's rows, and the count and scores of all that match.
 * @throws when the query has a filter and no span of days.
 */
export function readFlywheelListedEvaluationRows(db: Kysely<FlywheelTables>, query: FlywheelEvaluationQuery): Promise<FlywheelListedEvaluationRows> {
  return query.filter === undefined ? readUnfilteredEvaluationRows(db, query) : readFilteredEvaluationRows(db, query, query.filter)
}
