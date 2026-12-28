/**
 * The `flywheelStoreReviews` service: the deep reviews. A review is a set of
 * turns a person had judged again; each turn is one row and one `review` job,
 * so a review that was interrupted goes on with the turns not yet judged. A
 * method that names an agent and a review of another agent answers as if the
 * review did not exist.
 * @module @lyteboat/flywheel-store/reviews
 */

import { randomBytes } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import type { ExpressionBuilder } from 'kysely'
import { z } from 'zod'
import { FLYWHEEL_FAILURE_CATEGORIES, FLYWHEEL_REVIEW_MAX_TURNS } from '@lyteboat/contracts/flywheel'
import type {
  FlywheelConfirmState,
  FlywheelFailureCategory,
  FlywheelIssue,
  FlywheelJobClaim,
  FlywheelReview,
  FlywheelReviewJudging,
  FlywheelReviewKind,
  FlywheelReviewScope,
  FlywheelVerdict,
} from '@lyteboat/contracts/flywheel'
import { assertFlywheelTextFits } from './flywheel-column-lengths.ts'
import type { FlywheelDatabase } from './flywheel-database.ts'
import type { FlywheelIssuesTable, FlywheelReviewsTable, FlywheelTables } from './flywheel-tables.ts'
import { flywheelIssueId, flywheelIssueOf, judgedFlywheelIssueColumns, pendingFlywheelIssueRow, type FlywheelReviewTurnSeed } from './issue-rows.ts'
import { chargeFlywheelJobAttempt, endFlywheelJobAttempt, flywheelJobRow, isFlywheelJobClaimCurrent } from './job-rows.ts'
import { countFlywheelReviewTurns, endFlywheelReviewWithoutWaitingTurns, flywheelReviewOf, settleFlywheelReview } from './review-rows.ts'
import { sharedFlywheelDatabase } from './shared-flywheel-database.ts'

export type { FlywheelReviewTurnSeed }

/** What a deep review is created with. */
export interface FlywheelReviewCreation {
  agentId: string
  kind: FlywheelReviewKind
  name: string
  scope: FlywheelReviewScope
  /** The Studio account that starts it. */
  createdBy: string
  /** Its turns: at least one, at most {@link FLYWHEEL_REVIEW_MAX_TURNS}, none twice. */
  turns: FlywheelReviewTurnSeed[]
}

/** How a `review` job's attempt ended its turn: with a judging, or without one because the turn's log is gone. */
export type FlywheelReviewTurnResult =
  | {
    kind: 'judged'
    judging: FlywheelReviewJudging
    /** The skill active when the turn ended, as the log says; it replaces what the turn was created with. */
    skill?: string
  }
  | { kind: 'skipped' }

/** One review with what its detail shows beside its summary. */
export interface FlywheelReviewReading {
  review: FlywheelReview
  /** Its judged turns by category, a person's correction before the review's own; most turns first. */
  categories: { category: FlywheelFailureCategory; count: number }[]
  /** The skills its turns were active in, by name. */
  skills: string[]
}

/** Which turns of a review a listing covers, the worst verdict first. */
export interface FlywheelReviewTurnQuery {
  agentId: string
  reviewId: string
  verdicts?: FlywheelVerdict[]
  /** The turns without a verdict: waiting, skipped, or failed. With `verdicts`, those turns as well. */
  unjudged?: true
  /** A person's correction counts before the review's own category. */
  category?: FlywheelFailureCategory
  skill?: string
  /**
   * Where a person's decision about the turn stands. `confirmed` and
   * `rejected`: the turns a person decided so. `pending`: the turns whose
   * verdict asks for a decision (any but `good`) that nobody decided.
   * `not_needed`: the turns judged `good` that nobody decided.
   */
  confirmState?: FlywheelConfirmState | 'not_needed'
}

/** The `flywheelStoreReviews` service. */
export interface FlywheelStoreReviews {
  /**
   * Create a review in one transaction: its row, one `pending` row per turn,
   * and one `review` job per turn.
   * @param creation - the review and its turns.
   * @param now - the time.
   * @returns the review and its turns as created.
   * @throws with nothing written, when it has no turn, more than {@link FLYWHEEL_REVIEW_MAX_TURNS} turns or a turn limit above it, a turn twice, or a text longer than its column holds.
   */
  create(creation: FlywheelReviewCreation, now: number): Promise<{ review: FlywheelReview; turns: FlywheelIssue[] }>
  /**
   * Write how a `review` job's attempt ended its turn, in one transaction:
   * the turn's row, and the job's end with the tokens the judging used
   * settled against the agent's budget. Then the review ends if this was its
   * last waiting turn.
   * @param claim - the attempt's lease; a `review` job's.
   * @param result - the judging, or that the turn was skipped.
   * @param now - the time.
   * @param durationMs - how long the attempt ran, for the job.
   * @returns false, with nothing written but the tokens the judging used, when the claim's fence is no longer the job's.
   * @throws when the claim is not a `review` job's.
   */
  recordTurn(claim: FlywheelJobClaim, result: FlywheelReviewTurnResult, now: number, durationMs?: number): Promise<boolean>
  /**
   * Stop a running review: its queued and running jobs end `cancelled` with
   * their fence raised, so a running attempt's write is refused; its waiting
   * turns become `skipped`; the review ends `cancelled`.
   * @param agentId - the agent.
   * @param reviewId - the review.
   * @param now - the time.
   * @returns `not_running` for a review that had ended.
   */
  cancel(agentId: string, reviewId: string, now: number): Promise<'cancelled' | 'not_running' | 'not_found'>
  /**
   * Delete a review that ended, with its turns nobody acted on: rows that
   * are `open` or `dismissed` go, and every other row stays as an issue.
   * @param agentId - the agent.
   * @param reviewId - the review.
   * @returns `running` for a review that has not ended; it is cancelled first.
   */
  remove(agentId: string, reviewId: string): Promise<'removed' | 'running' | 'not_found'>
  /**
   * @param agentId - the agent.
   * @returns its reviews, newest first, in two statements whatever their number.
   */
  list(agentId: string): Promise<FlywheelReview[]>
  /**
   * @param agentId - the agent.
   * @param reviewId - the review.
   * @returns the review with its category counts and its skills, or undefined when the agent has no such review.
   */
  read(agentId: string, reviewId: string): Promise<FlywheelReviewReading | undefined>
  /**
   * @param query - which turns of which review.
   * @returns the turns, by verdict (`bad`, `fair`, `uncertain`, `good`, then the turns without one), within a verdict the turns without a score first and then the lowest score first; none when the agent has no such review.
   */
  turns(query: FlywheelReviewTurnQuery): Promise<FlywheelIssue[]>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelStoreReviews: FlywheelStoreReviews
  }
}

const categorySchema = z.enum(FLYWHEEL_FAILURE_CATEGORIES)

/** The verdicts a person decides about: every one but `good`. */
const VERDICTS_TO_DECIDE: readonly FlywheelVerdict[] = ['bad', 'fair', 'uncertain']

/** A turn's place by verdict in a review's listing; a turn without a verdict comes last. */
function verdictRank({ eb }: ExpressionBuilder<FlywheelTables, 'flywheel_issues'>) {
  return eb.case().when('verdict', '=', 'bad').then(0).when('verdict', '=', 'fair').then(1).when('verdict', '=', 'uncertain').then(2).when('verdict', '=', 'good').then(3).else(4).end()
}

function assertReviewCreatable(creation: FlywheelReviewCreation): void {
  const { turns, scope } = creation
  if (turns.length === 0) throw new Error('lyteboat flywheel store: a deep review needs at least one turn')
  if (turns.length > FLYWHEEL_REVIEW_MAX_TURNS) throw new Error(`lyteboat flywheel store: a deep review holds at most ${String(FLYWHEEL_REVIEW_MAX_TURNS)} turns, and this one has ${String(turns.length)}`)
  if (scope.turnLimit > FLYWHEEL_REVIEW_MAX_TURNS) throw new Error(`lyteboat flywheel store: a deep review's turn limit is at most ${String(FLYWHEEL_REVIEW_MAX_TURNS)}, and this one's is ${String(scope.turnLimit)}`)
  const seen = new Set<string>()
  for (const turn of turns) {
    const id = JSON.stringify([turn.sessionId, turn.turn])
    if (seen.has(id)) throw new Error(`lyteboat flywheel store: a deep review names turn ${String(turn.turn)} of session ${turn.sessionId} twice`)
    seen.add(id)
  }
}

/** Host service: the deep reviews. */
export default class FlywheelStoreReviewsService extends Service implements FlywheelStoreReviews {
  static inject = ['flywheelStore']
  private readonly database: FlywheelDatabase

  constructor(ctx: Context) {
    super(ctx, 'flywheelStoreReviews')
    this.database = sharedFlywheelDatabase(ctx)
  }

  async create(creation: FlywheelReviewCreation, now: number): Promise<{ review: FlywheelReview; turns: FlywheelIssue[] }> {
    assertReviewCreatable(creation)
    const { agentId } = creation
    const reviewRow: FlywheelReviewsTable = {
      id: randomBytes(16).toString('hex'),
      agent_id: agentId,
      kind: creation.kind,
      name: creation.name,
      scope: JSON.stringify(creation.scope),
      status: 'running',
      summary: null,
      created_by: creation.createdBy,
      created_at: now,
      updated_at: now,
      ended_at: null,
    }
    const issueRows = creation.turns.map(seed => pendingFlywheelIssueRow({ id: reviewRow.id, agentId }, seed, now))
    const jobRows = creation.turns.map((seed, position) => flywheelJobRow({ kind: 'review', agentId, sessionId: seed.sessionId, turn: seed.turn, reviewId: reviewRow.id }, now, position))
    assertFlywheelTextFits('flywheel_reviews', reviewRow)
    for (const row of issueRows) assertFlywheelTextFits('flywheel_issues', row)
    for (const row of jobRows) assertFlywheelTextFits('flywheel_jobs', row)
    const db = this.database.handle()
    await db.transaction().execute(async (trx) => {
      await trx.insertInto('flywheel_reviews').values(reviewRow).execute()
      for (const row of issueRows) await trx.insertInto('flywheel_issues').values(row).execute()
      for (const row of jobRows) await trx.insertInto('flywheel_jobs').values(row).execute()
    })
    const counted = await countFlywheelReviewTurns(db, [reviewRow.id])
    return { review: flywheelReviewOf(reviewRow, counted.get(reviewRow.id)), turns: issueRows.map(flywheelIssueOf) }
  }

  async recordTurn(claim: FlywheelJobClaim, result: FlywheelReviewTurnResult, now: number, durationMs?: number): Promise<boolean> {
    const { target } = claim.job
    if (target.kind !== 'review') throw new Error(`lyteboat flywheel store: job ${claim.job.id} is a ${target.kind} job; only a review job writes a review turn`)
    const usedTokens = result.kind === 'judged' ? result.judging.usedTokens : 0
    const columns: Partial<FlywheelIssuesTable> = result.kind === 'judged'
      ? { ...judgedFlywheelIssueColumns(result.judging, now), ...(result.skill === undefined ? {} : { skill: result.skill }) }
      : { judge_status: 'skipped', updated_at: now }
    assertFlywheelTextFits('flywheel_issues', columns)
    const db = this.database.handle()
    const written = await db.transaction().execute(async (trx) => {
      if (!await isFlywheelJobClaimCurrent(trx, claim)) {
        await chargeFlywheelJobAttempt(trx, claim, usedTokens, now)
        return false
      }
      await trx.updateTable('flywheel_issues').set(columns).where('id', '=', flywheelIssueId(target.reviewId, target)).where('agent_id', '=', target.agentId).execute()
      return endFlywheelJobAttempt(trx, claim, { status: 'done', now, usedTokens, ...(durationMs === undefined ? {} : { durationMs }) })
    })
    if (written) await settleFlywheelReview(db, target.reviewId, now)
    return written
  }

  cancel(agentId: string, reviewId: string, now: number): Promise<'cancelled' | 'not_running' | 'not_found'> {
    const db = this.database.handle()
    return db.transaction().execute(async (trx) => {
      const review = await trx.selectFrom('flywheel_reviews').select('status').where('id', '=', reviewId).where('agent_id', '=', agentId).executeTakeFirst()
      if (review === undefined) return 'not_found'
      if (review.status !== 'running') return 'not_running'
      // Not through `endFlywheelJobAttempt`: a job that ends there marks its turn an error turn, and a turn a person stopped is a skipped one.
      await trx.updateTable('flywheel_jobs')
        .set(({ eb }) => ({ status: 'cancelled', fence: eb('fence', '+', 1), lease_until: null, reserved_tokens: 0, ended_at: now, updated_at: now }))
        .where('kind', '=', 'review').where('review_id', '=', reviewId).where('agent_id', '=', agentId).where('status', 'in', ['queued', 'running'])
        .execute()
      await trx.updateTable('flywheel_issues').set({ judge_status: 'skipped', updated_at: now })
        .where('review_id', '=', reviewId).where('agent_id', '=', agentId).where('judge_status', '=', 'pending')
        .execute()
      // In this transaction: ended after it, a job finishing in between would end the review as completed.
      await endFlywheelReviewWithoutWaitingTurns(trx, reviewId, now, 'cancelled')
      return 'cancelled'
    })
  }

  remove(agentId: string, reviewId: string): Promise<'removed' | 'running' | 'not_found'> {
    return this.database.handle().transaction().execute(async (trx) => {
      const review = await trx.selectFrom('flywheel_reviews').select('status').where('id', '=', reviewId).where('agent_id', '=', agentId).executeTakeFirst()
      if (review === undefined) return 'not_found'
      if (review.status === 'running') return 'running'
      await trx.deleteFrom('flywheel_issues').where('review_id', '=', reviewId).where('agent_id', '=', agentId).where('status', 'in', ['open', 'dismissed']).execute()
      await trx.deleteFrom('flywheel_reviews').where('id', '=', reviewId).where('agent_id', '=', agentId).execute()
      return 'removed'
    })
  }

  async list(agentId: string): Promise<FlywheelReview[]> {
    const db = this.database.handle()
    const rows = await db.selectFrom('flywheel_reviews').selectAll().where('agent_id', '=', agentId).orderBy('created_at', 'desc').orderBy('id', 'desc').execute()
    // A review that ended holds its summary; only the others are counted, all in one statement.
    const counted = await countFlywheelReviewTurns(db, rows.filter(row => row.summary === null).map(row => row.id))
    return rows.map(row => flywheelReviewOf(row, counted.get(row.id)))
  }

  async read(agentId: string, reviewId: string): Promise<FlywheelReviewReading | undefined> {
    const db = this.database.handle()
    const row = await db.selectFrom('flywheel_reviews').selectAll().where('id', '=', reviewId).where('agent_id', '=', agentId).executeTakeFirst()
    if (row === undefined) return undefined
    const counted = await countFlywheelReviewTurns(db, [reviewId])
    const turns = await db.selectFrom('flywheel_issues').select(['skill', 'failure_category', 'category_override']).where('review_id', '=', reviewId).where('agent_id', '=', agentId).execute()
    const counts = new Map<FlywheelFailureCategory, number>()
    const skills = new Set<string>()
    for (const turn of turns) {
      if (turn.skill !== null) skills.add(turn.skill)
      const category = turn.category_override ?? turn.failure_category
      if (category === null) continue
      const known = categorySchema.parse(category)
      counts.set(known, (counts.get(known) ?? 0) + 1)
    }
    const categories = [...counts].map(([category, count]) => ({ category, count }))
      .sort((left, right) => right.count - left.count || FLYWHEEL_FAILURE_CATEGORIES.indexOf(left.category) - FLYWHEEL_FAILURE_CATEGORIES.indexOf(right.category))
    return { review: flywheelReviewOf(row, counted.get(reviewId)), categories, skills: [...skills].sort() }
  }

  async turns(query: FlywheelReviewTurnQuery): Promise<FlywheelIssue[]> {
    const { verdicts, category, skill, confirmState } = query
    const unjudged = query.unjudged === true
    // No dialect agrees on an empty `in ()`; no verdict matches none.
    if (verdicts?.length === 0 && !unjudged) return []
    let matching = this.database.handle().selectFrom('flywheel_issues').selectAll().where('review_id', '=', query.reviewId).where('agent_id', '=', query.agentId)
    if (verdicts !== undefined && verdicts.length > 0) matching = matching.where(({ eb, or }) => unjudged ? or([eb('verdict', 'in', verdicts), eb('verdict', 'is', null)]) : eb('verdict', 'in', verdicts))
    else if (unjudged) matching = matching.where('verdict', 'is', null)
    if (category !== undefined) matching = matching.where(({ eb, fn }) => eb(fn.coalesce('category_override', 'failure_category'), '=', category))
    if (skill !== undefined) matching = matching.where('skill', '=', skill)
    if (confirmState === 'not_needed') matching = matching.where('confirm_state', '=', 'pending').where('verdict', '=', 'good')
    else if (confirmState === 'pending') matching = matching.where('confirm_state', '=', 'pending').where('verdict', 'in', VERDICTS_TO_DECIDE)
    else if (confirmState !== undefined) matching = matching.where('confirm_state', '=', confirmState)
    const rows = await matching
      .orderBy(verdictRank)
      .orderBy(({ eb }) => eb.case().when('score', 'is', null).then(0).else(1).end())
      .orderBy('score').orderBy('asked_at').orderBy('id')
      .execute()
    return rows.map(flywheelIssueOf)
  }
}
