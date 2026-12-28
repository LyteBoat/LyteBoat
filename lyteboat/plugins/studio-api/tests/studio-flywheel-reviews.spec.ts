/**
 * The deep review's endpoints over a real listener, for an editor or an
 * admin: starting a review of picked turns or of the lowest-scored turns a
 * filter matches, which needs a scoring process, leaves out the turns a
 * person already decided about, holds no more turns than the deployment
 * configures, and is audited; the preview that lists the turns a filter's
 * review would take, and agrees with the review then started; the list, one review, its
 * turns under each filter, and one session's latest review turns; cancelling
 * and deleting, audited; and that a viewer is refused on every one.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FLYWHEEL_REVIEW_MAX_TURNS } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelReviewCreateAnswer, StudioFlywheelReviewDetail, StudioFlywheelReviewList, StudioFlywheelReviewTurnsAnswer, StudioFlywheelTurnList } from '@lyteboat/contracts/studio-flywheel'
import { DAY, ONE_DAY, judgedTurn, recordJudgedTurns, scoredCapability, studioFlywheelFixture, syncFlywheelAgent } from './studio-flywheel-fixture.ts'
import { judgeReviewTurns, reviewJudgedTurns, serveFlywheelAgent } from './studio-flywheel-review-fixture.ts'

type Fixture = Awaited<ReturnType<typeof studioFlywheelFixture>>

/** The Studio with `alpha` known to the flywheel, three of its turns scored, and a scoring process serving it. */
async function fixtureWithScoredTurns(): Promise<Fixture> {
  const fixture = await studioFlywheelFixture()
  await syncFlywheelAgent(fixture.ctx)
  await recordJudgedTurns(fixture.ctx, [
    judgedTurn(1, { capabilities: [scoredCapability('Order lookup', 2)], score: 2, verdict: 'fair' }),
    judgedTurn(2, { score: 1, verdict: 'bad' }),
    judgedTurn(3),
  ])
  await serveFlywheelAgent(fixture.ctx)
  return fixture
}

const picked = (...turns: number[]): { agentId: string; turns: { sessionId: string; turn: number }[] } => ({ agentId: 'alpha', turns: turns.map(turn => ({ sessionId: 's1', turn })) })
const reviewAudit = (fixture: Fixture): Record<string, unknown>[] => fixture.audit().filter(line => String(line['action']).startsWith('flywheel.review.'))

describe('POST flywheel/reviews', () => {
  it('starts a review of the picked turns, each seeded from its evaluation, queues their jobs, and writes it to the audit log', async () => {
    const fixture = await fixtureWithScoredTurns()
    const { ctx, post } = fixture

    const answer = await post<StudioFlywheelReviewCreateAnswer>('flywheel/reviews', picked(2, 1))

    expect(answer).toEqual({ status: 200, body: { reviewId: expect.any(String), turns: 2 } })
    const { reviewId } = answer.body
    expect((await ctx.flywheelStoreReviews.read('alpha', reviewId))?.review).toMatchObject({
      kind: 'selected', name: '深度评审 · 2 轮', status: 'running', createdBy: 'root', scope: { requestedTurns: 2, turnLimit: 2 }, summary: { turns: 2, judged: 0 },
    })
    const turns = await ctx.flywheelStoreReviews.turns({ agentId: 'alpha', reviewId })
    expect(turns.map(turn => [turn.turn, turn.userId, turn.questionExcerpt, turn.skill ?? null, turn.askedAt]).toSorted()).toEqual([
      [1, 'u1', 'question 1', 'orders', judgedTurn(1).askedAt],
      [2, 'u1', 'question 2', null, judgedTurn(2).askedAt],
    ])
    expect((await ctx.flywheelStoreJobs.list({ kinds: ['review'], statuses: ['queued'], limit: 10 })).total).toBe(2)
    expect(reviewAudit(fixture)).toMatchObject([{ actor: 'root', action: 'flywheel.review.create', agentId: 'alpha', reviewId, kind: 'selected', turns: 2 }])
  })

  it('keeps the name and the judging model a person gave', async () => {
    const { ctx, post } = await fixtureWithScoredTurns()

    const { body } = await post<StudioFlywheelReviewCreateAnswer>('flywheel/reviews', { ...picked(1), name: 'Refund complaints', judgeModel: 'mock/judges/large' })

    expect((await ctx.flywheelStoreReviews.read('alpha', body.reviewId))?.review).toMatchObject({ name: 'Refund complaints', scope: { judgeModel: { provider: 'mock', model: 'judges/large' } } })
  })

  it('leaves out the turns a person already confirmed or rejected, and is refused as a conflict when none is left', async () => {
    const fixture = await fixtureWithScoredTurns()
    const { ctx, post } = fixture
    const { ids } = await reviewJudgedTurns(ctx, [{ verdict: 'bad' }, { verdict: 'fair' }, { verdict: 'fair' }])
    await ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: ids.get(1) ?? '', state: 'confirmed', actor: 'root' }, Date.now())
    await ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: ids.get(2) ?? '', state: 'rejected', actor: 'root' }, Date.now())

    const partly = await post<StudioFlywheelReviewCreateAnswer>('flywheel/reviews', picked(1, 2, 3))
    const none = await post('flywheel/reviews', picked(1, 2))

    expect(partly).toMatchObject({ status: 200, body: { turns: 1 } })
    expect((await ctx.flywheelStoreReviews.read('alpha', partly.body.reviewId))?.review).toMatchObject({ name: '深度评审 · 1 轮', scope: { requestedTurns: 3, turnLimit: 3 } })
    expect((await ctx.flywheelStoreReviews.turns({ agentId: 'alpha', reviewId: partly.body.reviewId })).map(turn => turn.turn)).toEqual([3])
    expect(none).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
    expect(reviewAudit(fixture)).toHaveLength(1)
  })

  it('starts a review of the lowest-scored turns of a day that a filter matches, cut to its limit', async () => {
    const { ctx, post } = await fixtureWithScoredTurns()

    const answer = await post<StudioFlywheelReviewCreateAnswer>('flywheel/reviews', { agentId: 'alpha', filter: { day: DAY, limit: 2 } })

    expect(answer).toMatchObject({ status: 200, body: { turns: 2 } })
    expect((await ctx.flywheelStoreReviews.read('alpha', answer.body.reviewId))?.review).toMatchObject({ kind: 'filtered', name: '深度评审 · 2 轮', scope: { requestedTurns: 2, turnLimit: 2, day: DAY, filter: {} } })
    expect((await ctx.flywheelStoreReviews.turns({ agentId: 'alpha', reviewId: answer.body.reviewId })).map(turn => turn.turn).toSorted()).toEqual([1, 2])
  })

  it('is refused as a conflict when no judged turn of the day matches the filter', async () => {
    const { post } = await fixtureWithScoredTurns()

    expect(await post('flywheel/reviews', { agentId: 'alpha', filter: { day: '2026-03-11', limit: 5 } })).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
  })

  it('is refused, with nothing created, while no scoring process serves the agent and while its scoring is off', async () => {
    const fixture = await studioFlywheelFixture()
    const { ctx, post } = fixture
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1)])

    const unserved = await post('flywheel/reviews', picked(1))
    await serveFlywheelAgent(ctx)
    await ctx.flywheelStoreAgents.update('alpha', { enabled: false })
    const disabled = await post('flywheel/reviews', picked(1))

    expect(unserved).toMatchObject({ status: 412, body: { error: { code: 'precondition_failed' } } })
    expect(disabled).toMatchObject({ status: 412, body: { error: { code: 'precondition_failed' } } })
    expect(await ctx.flywheelStoreReviews.list('alpha')).toEqual([])
  })

  it.each([
    ['both turns and a filter', { ...picked(1), filter: { day: DAY, limit: 5 } }],
    ['neither turns nor a filter', { agentId: 'alpha' }],
    ['201 turns', picked(...Array.from({ length: 201 }, (_, index) => index + 1))],
    ['a turn that was never scored', picked(1, 9)],
    ['a turn twice', picked(1, 1)],
    ['a judging model that is not provider/model', { ...picked(1), judgeModel: 'judge' }],
    ['a filter day that is no day', { agentId: 'alpha', filter: { day: '2026-02-30', limit: 5 } }],
  ])('refuses %s as invalid, with nothing created', async (_fault, request) => {
    const fixture = await fixtureWithScoredTurns()

    const answer = await fixture.post('flywheel/reviews', request)

    expect(answer).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(await fixture.ctx.flywheelStoreReviews.list('alpha')).toEqual([])
  })

  it('refuses more turns than the deployment lets one review hold, picked or as a filter\'s limit, and takes exactly that many', async () => {
    const fixture = await studioFlywheelFixture({ config: { flywheelReviewMaxTurns: 2 } })
    const { ctx, post } = fixture
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2), judgedTurn(3)])
    await serveFlywheelAgent(ctx)

    const tooManyPicked = await post<{ error: { message: string } }>('flywheel/reviews', picked(1, 2, 3))
    const tooWide = await post<{ error: { message: string } }>('flywheel/reviews', { agentId: 'alpha', filter: { day: DAY, limit: 3 } })
    const whole = await post<StudioFlywheelReviewCreateAnswer>('flywheel/reviews', picked(1, 2))
    const widest = await post<StudioFlywheelReviewCreateAnswer>('flywheel/reviews', { agentId: 'alpha', filter: { day: DAY, limit: 2 } })

    expect(tooManyPicked).toMatchObject({ status: 400, body: { error: { code: 'invalid_request', message: 'turns: one deep review holds at most 2 turns here, and 3 were picked' } } })
    expect(tooWide).toMatchObject({ status: 400, body: { error: { code: 'invalid_request', message: 'filter.limit: one deep review holds at most 2 turns here' } } })
    expect([whole.body.turns, widest.body.turns]).toEqual([2, 2])
    expect(await ctx.flywheelStoreReviews.list('alpha')).toHaveLength(2)
  })

  it.each([0, FLYWHEEL_REVIEW_MAX_TURNS + 1, 1.5])('fails at load when flywheelReviewMaxTurns is %s', async (flywheelReviewMaxTurns) => {
    await expect(studioFlywheelFixture({ config: { flywheelReviewMaxTurns } })).rejects.toThrow()
  })

  it('answers not found for an agent the flywheel does not know', async () => {
    const { post } = await fixtureWithScoredTurns()

    expect(await post('flywheel/reviews', { agentId: 'nobody', turns: [{ sessionId: 's1', turn: 1 }] })).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
  })
})

describe('flywheel/evaluations with reviewLimit', () => {
  /** Five scored turns of the day, turn 2 the lowest and already confirmed by a person. */
  async function fixtureWithDecidedLowestTurn(config: { flywheelReviewMaxTurns?: number } = {}): Promise<Fixture> {
    const fixture = await studioFlywheelFixture({ config })
    await syncFlywheelAgent(fixture.ctx)
    await recordJudgedTurns(fixture.ctx, [
      judgedTurn(1, { score: 2, verdict: 'fair' }),
      judgedTurn(2, { score: 1, verdict: 'bad' }),
      judgedTurn(3),
      judgedTurn(4, { score: 3, verdict: 'fair' }),
      judgedTurn(5, { score: 1.5, verdict: 'bad' }),
    ])
    await serveFlywheelAgent(fixture.ctx)
    const { ids } = await reviewJudgedTurns(fixture.ctx, [{ verdict: 'fair' }, { verdict: 'bad' }])
    await fixture.ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: ids.get(2) ?? '', state: 'confirmed', actor: 'root' }, Date.now())
    return fixture
  }

  it('lists the turns a review of the same day and limit then takes, in its order: the lowest-scored up to the limit, without those a person decided about', async () => {
    const { ctx, get, post } = await fixtureWithDecidedLowestTurn()

    const newest = await get<StudioFlywheelTurnList>(`flywheel/evaluations?agent=alpha&${ONE_DAY}`, 'admin')
    const preview = await get<StudioFlywheelTurnList>(`flywheel/evaluations?agent=alpha&${ONE_DAY}&reviewLimit=3`, 'admin')
    const started = await post<StudioFlywheelReviewCreateAnswer>('flywheel/reviews', { agentId: 'alpha', filter: { day: DAY, limit: 3 } })

    expect(newest.body.rows.map(row => row.turn)).toEqual([5, 4, 3, 2, 1])
    // Turns 2, 5, and 1 are the three lowest; a person already confirmed turn 2.
    expect(preview).toMatchObject({ status: 200, body: { total: 2, scored: 2, mean: 1.75, nextOffset: null } })
    expect(preview.body.rows.map(row => [row.turn, row.score])).toEqual([[5, 1.5], [1, 2]])
    expect(started).toMatchObject({ status: 200, body: { turns: preview.body.total } })
    expect((await ctx.flywheelStoreReviews.read('alpha', started.body.reviewId))?.review.scope).toMatchObject({ requestedTurns: 3, turnLimit: 3 })
    expect((await ctx.flywheelStoreReviews.turns({ agentId: 'alpha', reviewId: started.body.reviewId })).map(turn => turn.turn).toSorted()).toEqual(preview.body.rows.map(row => row.turn).toSorted())
  })

  it('narrows by the same filter the review is started with, and lists nothing when a person decided about every match', async () => {
    const { ctx, get, post } = await fixtureWithDecidedLowestTurn()

    const fair = await get<StudioFlywheelTurnList>(`flywheel/evaluations?agent=alpha&${ONE_DAY}&reviewLimit=5&quality=medium`, 'admin')
    const started = await post<StudioFlywheelReviewCreateAnswer>('flywheel/reviews', { agentId: 'alpha', filter: { day: DAY, limit: 5, quality: 'medium' } })
    const decided = await get<StudioFlywheelTurnList>(`flywheel/evaluations?agent=alpha&${ONE_DAY}&reviewLimit=1`, 'admin')
    const refused = await post('flywheel/reviews', { agentId: 'alpha', filter: { day: DAY, limit: 1 } })

    expect((await ctx.flywheelStoreReviews.turns({ agentId: 'alpha', reviewId: started.body.reviewId })).map(turn => turn.turn).toSorted()).toEqual(fair.body.rows.map(row => row.turn).toSorted())
    expect(fair.body.total).toBe(fair.body.rows.length)
    expect(fair.body.rows.length).toBeGreaterThan(0)
    expect(decided.body).toEqual({ total: 0, scored: 0, mean: null, rows: [], nextOffset: null })
    expect(refused.status).toBe(409)
  })

  it('creates nothing, and is refused for a viewer, a span of several days, no turn at all, and more turns than one review holds here', async () => {
    const fixture = await fixtureWithDecidedLowestTurn({ flywheelReviewMaxTurns: 4 })
    const { ctx, get } = fixture
    const reviewsBefore = (await ctx.flywheelStoreReviews.list('alpha')).length

    const viewer = await get(`flywheel/evaluations?agent=alpha&${ONE_DAY}&reviewLimit=3`)
    const severalDays = await get(`flywheel/evaluations?agent=alpha&from=2026-03-09&to=${DAY}&reviewLimit=3`, 'admin')
    const none = await get(`flywheel/evaluations?agent=alpha&${ONE_DAY}&reviewLimit=0`, 'admin')
    const tooMany = await get(`flywheel/evaluations?agent=alpha&${ONE_DAY}&reviewLimit=5`, 'admin')
    const most = await get<StudioFlywheelTurnList>(`flywheel/evaluations?agent=alpha&${ONE_DAY}&reviewLimit=4`, 'admin')

    expect([viewer.status, severalDays.status, none.status, tooMany.status, most.status]).toEqual([403, 400, 400, 400, 200])
    expect(tooMany.body).toMatchObject({ error: { code: 'invalid_request', message: expect.stringContaining('from 1 to 4 turns here') } })
    expect(most.body.rows.map(row => row.turn)).toEqual([5, 1, 4])
    expect((await ctx.flywheelStoreReviews.list('alpha')).length).toBe(reviewsBefore)
    expect(existsSync(join(fixture.studio.studioDir, 'audit.jsonl'))).toBe(false)
  })
})

describe('flywheel/reviews', () => {
  it('lists the agent\'s reviews, the newest first, and answers one with its categories and skills', async () => {
    const { ctx, get } = await fixtureWithScoredTurns()
    const first = await reviewJudgedTurns(ctx, [{ verdict: 'bad' }, { verdict: 'fair', failureCategory: 'tool_misuse' }, { verdict: 'bad' }])
    await new Promise(resolve => setTimeout(resolve, 5))
    const second = await reviewJudgedTurns(ctx, ['waiting'])

    const list = await get<StudioFlywheelReviewList>('flywheel/reviews?agent=alpha', 'admin')
    const detail = await get<StudioFlywheelReviewDetail>(`flywheel/reviews/${first.reviewId}?agent=alpha`, 'admin')

    expect(list.status).toBe(200)
    expect(list.body.reviews.map(review => [review.id, review.status, review.summary.turns, review.summary.judged])).toEqual([[second.reviewId, 'running', 1, 0], [first.reviewId, 'completed', 3, 3]])
    expect(detail).toMatchObject({
      status: 200,
      body: {
        review: { id: first.reviewId, name: 'Picked turns', status: 'completed', summary: { verdicts: { bad: 2, fair: 1, good: 0, uncertain: 0 } } },
        categories: [{ category: 'answer_quality', count: 2 }, { category: 'tool_misuse', count: 1 }],
        skills: [],
      },
    })
  })

  it('answers not found for a review the agent does not have, and for an unknown agent', async () => {
    const { ctx, get } = await fixtureWithScoredTurns()
    await syncFlywheelAgent(ctx, 'beta')
    const { reviewId } = await reviewJudgedTurns(ctx, ['waiting'])

    expect(await get(`flywheel/reviews/${reviewId}?agent=beta`, 'admin')).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(await get(`flywheel/reviews/${reviewId}/turns?agent=beta`, 'admin')).toMatchObject({ status: 404 })
    expect(await get('flywheel/reviews/no-such-review?agent=alpha', 'admin')).toMatchObject({ status: 404 })
    expect(await get('flywheel/reviews?agent=nobody', 'admin')).toMatchObject({ status: 404 })
    expect(await get('flywheel/reviews?agent=beta', 'admin')).toEqual({ status: 200, body: { reviews: [] } })
  })
})

describe('flywheel/reviews/:id/turns', () => {
  it('answers the review\'s turns, the worst first, each with its review\'s name, and narrows them by verdict, category, skill, and decision', async () => {
    const { ctx, get } = await fixtureWithScoredTurns()
    const { reviewId, ids } = await reviewJudgedTurns(ctx, [{ verdict: 'fair', score: 3 }, { verdict: 'bad', score: 1, failureCategory: 'tool_misuse' }, { verdict: 'good', score: 4.6 }])
    await ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: ids.get(2) ?? '', state: 'confirmed', actor: 'root' }, Date.now())
    const turnsOf = async (query: string): Promise<number[]> => (await get<StudioFlywheelReviewTurnsAnswer>(`flywheel/reviews/${reviewId}/turns?agent=alpha${query}`, 'admin')).body.turns.map(turn => turn.turn)

    const all = await get<StudioFlywheelReviewTurnsAnswer>(`flywheel/reviews/${reviewId}/turns?agent=alpha`, 'admin')

    expect(all.status).toBe(200)
    expect(all.body.turns.map(turn => [turn.turn, turn.verdict, turn.reviewName, turn.caseFile])).toEqual([[2, 'bad', 'Picked turns', null], [1, 'fair', 'Picked turns', null], [3, 'good', 'Picked turns', null]])
    expect(await turnsOf('&verdict=fair')).toEqual([1])
    expect(await turnsOf('&category=tool_misuse')).toEqual([2])
    expect(await turnsOf('&skill=orders')).toEqual([])
    expect(await turnsOf('&confirm=confirmed')).toEqual([2])
    expect(await turnsOf('&confirm=pending')).toEqual([1])
    expect(await turnsOf('&verdict=bad&confirm=pending')).toEqual([])
  })

  it('narrows to the turns without a verdict, and to the good turns nobody had to decide about', async () => {
    const { ctx, get } = await fixtureWithScoredTurns()
    await recordJudgedTurns(ctx, [judgedTurn(4), judgedTurn(5)])
    const { reviewId, ids } = await reviewJudgedTurns(ctx, [{ verdict: 'fair', score: 3 }, { verdict: 'good', score: 4.6 }, { verdict: 'good', score: 4.8 }, { verdict: 'bad', score: 1 }, 'waiting'])
    await ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: ids.get(3) ?? '', state: 'confirmed', actor: 'root' }, Date.now())
    const turnsOf = async (query: string): Promise<number[]> => (await get<StudioFlywheelReviewTurnsAnswer>(`flywheel/reviews/${reviewId}/turns?agent=alpha&${query}`, 'admin')).body.turns.map(turn => turn.turn)

    expect(await turnsOf('verdict=unjudged')).toEqual([5])
    expect(await turnsOf('confirm=not_needed')).toEqual([2])
    expect(await turnsOf('verdict=unjudged&confirm=not_needed')).toEqual([])
    expect(await turnsOf('verdict=good&confirm=not_needed')).toEqual([2])
  })

  it.each(['verdict=worst', 'category=typo', 'confirm=maybe'])('refuses %s as invalid', async (query) => {
    const { ctx, get } = await fixtureWithScoredTurns()
    const { reviewId } = await reviewJudgedTurns(ctx, ['waiting'])

    expect(await get(`flywheel/reviews/${reviewId}/turns?agent=alpha&${query}`, 'admin')).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
  })
})

describe('flywheel/agents/:id/sessions/:sid/reviews', () => {
  it('answers each reviewed turn of the session as its latest review judged it, and no review name once that review was deleted', async () => {
    const { ctx, get } = await fixtureWithScoredTurns()
    const first = await reviewJudgedTurns(ctx, [{ verdict: 'bad' }, { verdict: 'fair' }])
    await ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: first.ids.get(1) ?? '', state: 'confirmed', actor: 'root' }, Date.now())
    const second = await reviewJudgedTurns(ctx, ['waiting', { verdict: 'good' }])
    await ctx.flywheelStoreReviews.remove('alpha', first.reviewId)

    const answer = await get<StudioFlywheelReviewTurnsAnswer>('flywheel/agents/alpha/sessions/s1/reviews', 'admin')
    const elsewhere = await get<StudioFlywheelReviewTurnsAnswer>('flywheel/agents/alpha/sessions/s2/reviews', 'admin')

    expect(answer.status).toBe(200)
    expect(answer.body.turns.map(turn => [turn.turn, turn.reviewId, turn.reviewName, turn.verdict, turn.status]).toSorted()).toEqual([
      [1, first.reviewId, null, 'bad', 'confirmed'],
      [2, second.reviewId, 'Picked turns', 'good', 'open'],
    ])
    expect(elsewhere).toEqual({ status: 200, body: { turns: [] } })
    expect(await get('flywheel/agents/nobody/sessions/s1/reviews', 'admin')).toMatchObject({ status: 404 })
  })
})

describe('cancelling and deleting a review', () => {
  it('cancels a running review once, skipping its waiting turns, and writes it to the audit log', async () => {
    const fixture = await fixtureWithScoredTurns()
    const { ctx, post } = fixture
    const { reviewId } = await reviewJudgedTurns(ctx, [{ verdict: 'bad' }, 'waiting'])

    const cancelled = await post(`flywheel/reviews/${reviewId}/cancel`, { agentId: 'alpha' })
    const again = await post(`flywheel/reviews/${reviewId}/cancel`, { agentId: 'alpha' })

    expect(cancelled).toEqual({ status: 200, body: { cancelled: true } })
    expect(again).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
    expect((await ctx.flywheelStoreReviews.read('alpha', reviewId))?.review).toMatchObject({ status: 'cancelled', summary: { turns: 2, judged: 1 } })
    expect((await ctx.flywheelStoreReviews.turns({ agentId: 'alpha', reviewId })).map(turn => turn.judgeStatus)).toEqual(['done', 'skipped'])
    expect(reviewAudit(fixture)).toMatchObject([{ actor: 'root', action: 'flywheel.review.cancel', agentId: 'alpha', reviewId }])
    expect(await post('flywheel/reviews/no-such-review/cancel', { agentId: 'alpha' })).toMatchObject({ status: 404 })
    expect(await post(`flywheel/reviews/${reviewId}/cancel`, {})).toMatchObject({ status: 400 })
  })

  it('refuses to delete a review that runs, deletes it once it ended, and writes the deletion to the audit log', async () => {
    const fixture = await fixtureWithScoredTurns()
    const { ctx, studio } = fixture
    const admin = await studio.login('root', 'pw-root')
    const { reviewId } = await reviewJudgedTurns(ctx, [{ verdict: 'bad' }, 'waiting'])
    const remove = (): ReturnType<typeof studio.call> => studio.call('DELETE', `flywheel/reviews/${reviewId}?agent=alpha`, { token: admin })

    const running = await remove()
    await judgeReviewTurns(ctx, [])
    await ctx.flywheelStoreReviews.cancel('alpha', reviewId, Date.now())
    const removed = await remove()
    const gone = await remove()

    expect(running).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
    expect(removed).toMatchObject({ status: 200, body: { removed: true } })
    expect(gone).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(await ctx.flywheelStoreReviews.list('alpha')).toEqual([])
    expect(reviewAudit(fixture)).toMatchObject([{ actor: 'root', action: 'flywheel.review.delete', agentId: 'alpha', reviewId }])
  })
})

describe('a viewer and the deep review\'s endpoints', () => {
  it('is refused on every one, and nothing changes', async () => {
    const fixture = await fixtureWithScoredTurns()
    const { ctx, get, post, studio } = fixture
    const viewer = await studio.login('vera', 'pw-vera')
    const { reviewId } = await reviewJudgedTurns(ctx, [{ verdict: 'bad' }, 'waiting'])

    const answers = [
      await get('flywheel/reviews?agent=alpha'),
      await get(`flywheel/reviews/${reviewId}?agent=alpha`),
      await get(`flywheel/reviews/${reviewId}/turns?agent=alpha`),
      await get('flywheel/agents/alpha/sessions/s1/reviews'),
      await post('flywheel/reviews', picked(3), 'viewer'),
      await post(`flywheel/reviews/${reviewId}/cancel`, { agentId: 'alpha' }, 'viewer'),
      await studio.call('DELETE', `flywheel/reviews/${reviewId}?agent=alpha`, { token: viewer }),
    ]

    expect(answers.map(answer => answer.status)).toEqual([403, 403, 403, 403, 403, 403, 403])
    for (const answer of answers) expect(answer.body).toMatchObject({ error: { code: 'forbidden' } })
    expect((await ctx.flywheelStoreReviews.list('alpha')).map(review => [review.id, review.status])).toEqual([[reviewId, 'running']])
    // No line was ever written, so the audit log does not exist.
    expect(existsSync(join(studio.studioDir, 'audit.jsonl'))).toBe(false)
  })
})
