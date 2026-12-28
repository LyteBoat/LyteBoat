/**
 * The flywheel page's turn list and turn detail over a real listener: a page
 * of an agent's judged turns with each turn's capability, flags, and score,
 * narrowed by the query's conditions; one turn with its evaluation and its
 * question and reply from the session log; and what a viewer never reads of
 * either, a review or an issue.
 */
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelIssue, FlywheelTurnReview } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelTurnDetail, StudioFlywheelTurnList } from '@lyteboat/contracts/studio-flywheel'
import { storeStudioSession } from './studio-fixture.ts'
import { DAY, DAY_MS, MINUTE_MS, MORNING, ONE_DAY, judgedTurn, recordJudgedTurns, scoredCapability, studioFlywheelFixture, syncFlywheelAgent } from './studio-flywheel-fixture.ts'

const TURNS = `flywheel/evaluations?agent=alpha&${ONE_DAY}`
const NO_FLAGS = { handoff: false, toolError: false, contextLost: false, clarification: false, newDemand: false, rejected: false, falseRejection: false, boundaryViolation: false, verificationFailed: false, runError: false }

/** Start a deep review of one turn of session `s1` of `alpha` and judge it, as a scoring process does. */
async function reviewTurn(ctx: Context, turn: number, review: Partial<FlywheelTurnReview> = {}, now = MORNING + 30 * MINUTE_MS): Promise<FlywheelIssue> {
  const created = await ctx.flywheelStoreReviews.create({
    agentId: 'alpha', kind: 'selected', name: `Review of turn ${String(turn)}`, scope: { requestedTurns: 1, turnLimit: 1 }, createdBy: 'root',
    turns: [{ sessionId: 's1', turn, askedAt: MORNING + turn * MINUTE_MS, questionExcerpt: `question ${String(turn)}` }],
  }, now)
  const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now, leaseMs: MINUTE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['review'] })
  if (claim === undefined) throw new Error('no review job is queued')
  await ctx.flywheelStoreReviews.recordTurn(claim, {
    kind: 'judged',
    judging: {
      review: { route: 'quality', verdict: 'bad', score: 2.1, dimensions: [], failureCategory: 'answer_quality', summary: 'The agent answered another question.', nextTurnSignal: 'absent', reusedEvaluation: false, ...review },
      stamp: { model: 'mock/judge', rubricVersion: '1', promptVersion: '1' },
      modelCalls: 0,
      usedTokens: 0,
      rawOutputs: [],
    },
  }, now)
  const issue = created.turns[0]
  if (issue === undefined) throw new Error('the review has no turn')
  return issue
}

describe('flywheel/evaluations', () => {
  it('lists the days\' judged turns newest first, each with its capability, its flags, and the score that counts, and the mean of all', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [
      judgedTurn(1, { capabilities: [scoredCapability('Order lookup', 2)], score: 2, verdict: 'bad', contextLoss: 'forgot the order', attributions: [{ category: 'tool_error', explanation: 'The lookup timed out.' }] }),
      judgedTurn(2, { boundary: 'false_rejection', handoff: 'human', verdict: 'bad', score: 1 }, { outcome: 'rejected', sessionId: 's2', userId: 'u2' }),
      judgedTurn(3, { verification: 'verification_failed', score: 4, clarification: { gap: 'which order' }, newDemand: { label: 'Gift cards', goal: 'Buy a gift card.' } }),
      judgedTurn(4, { boundary: 'boundary_violation', score: 0, verdict: 'bad' }, { outcome: 'errored' }),
      judgedTurn(5, {}, { askedAt: MORNING - DAY_MS }),
    ])

    const { status, body } = await get<StudioFlywheelTurnList>(TURNS)

    expect(status).toBe(200)
    expect(body).toEqual({
      total: 4,
      scored: 3,
      mean: 1,
      nextOffset: null,
      rows: [
        { evaluationId: expect.any(String), sessionId: 's1', turn: 4, userId: 'u1', askedAt: MORNING + 4 * MINUTE_MS, question: 'question 4', capabilityId: null, capabilityName: null, score: 0, verdict: 'bad', flags: { ...NO_FLAGS, boundaryViolation: true, runError: true }, review: null },
        { evaluationId: expect.any(String), sessionId: 's1', turn: 3, userId: 'u1', askedAt: MORNING + 3 * MINUTE_MS, question: 'question 3', capabilityId: null, capabilityName: null, score: null, verdict: 'good', flags: { ...NO_FLAGS, clarification: true, newDemand: true, verificationFailed: true }, review: null },
        { evaluationId: expect.any(String), sessionId: 's2', turn: 2, userId: 'u2', askedAt: MORNING + 2 * MINUTE_MS, question: 'question 2', capabilityId: null, capabilityName: null, score: 1, verdict: 'bad', flags: { ...NO_FLAGS, handoff: true, rejected: true, falseRejection: true }, review: null },
        { evaluationId: expect.any(String), sessionId: 's1', turn: 1, userId: 'u1', askedAt: MORNING + MINUTE_MS, question: 'question 1', capabilityId: 'skill-orders', capabilityName: 'Order lookup', score: 2, verdict: 'bad', flags: { ...NO_FLAGS, toolError: true, contextLost: true }, review: null },
      ],
    })
  })

  it('pages fifty turns at a time and keeps the total and the mean of all that match on every page', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, Array.from({ length: 52 }, (_, index) => judgedTurn(index + 1, { score: index < 26 ? 2 : 4 })))

    const first = await get<StudioFlywheelTurnList>(TURNS)
    const second = await get<StudioFlywheelTurnList>(`${TURNS}&offset=50`)
    const beyond = await get<StudioFlywheelTurnList>(`${TURNS}&offset=52`)

    expect(first.body).toMatchObject({ total: 52, scored: 52, mean: 3, nextOffset: 50 })
    expect(first.body.rows.map(row => row.turn)).toEqual(Array.from({ length: 50 }, (_, index) => 52 - index))
    expect(second.body).toMatchObject({ total: 52, scored: 52, mean: 3, nextOffset: null })
    expect(second.body.rows.map(row => row.turn)).toEqual([2, 1])
    expect(beyond.body).toMatchObject({ total: 52, rows: [], nextOffset: null })
  })

  it('narrows by the query\'s conditions, each under its own name and a flag as 1', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [
      judgedTurn(1, { capabilities: [scoredCapability('Order lookup', 2)], score: 2 }),
      judgedTurn(2, { capabilities: [scoredCapability('Refunds')], score: 5, clarification: { gap: 'which order' } }),
      judgedTurn(3, { capabilities: [scoredCapability('Refunds')], score: 3.5 }),
      judgedTurn(4, { score: 1 }, { outcome: 'rejected', sessionId: 'elsewhere', firstTurn: true }),
    ])
    const turnsOf = async (query: string): Promise<{ turns: number[]; total: number; mean: number | null }> => {
      const { body } = await get<StudioFlywheelTurnList>(`${TURNS}&${query}`)
      return { turns: body.rows.map(row => row.turn), total: body.total, mean: body.mean }
    }

    expect(await turnsOf('stage=low_score')).toEqual({ turns: [1], total: 1, mean: 2 })
    expect(await turnsOf('capabilityId=skill-refunds')).toEqual({ turns: [3, 2], total: 2, mean: 4.25 })
    expect(await turnsOf('capabilityId=skill-refunds&clarification=1')).toEqual({ turns: [2], total: 1, mean: 5 })
    expect(await turnsOf('priorCapabilityId=skill-orders&quality=high')).toEqual({ turns: [2], total: 1, mean: 5 })
    expect(await turnsOf('outcome=rejected&position=first')).toEqual({ turns: [4], total: 1, mean: 1 })
    expect(await turnsOf('search=elsewhere')).toEqual({ turns: [4], total: 1, mean: 1 })
    expect(await turnsOf(`search=${encodeURIComponent('question 3')}`)).toEqual({ turns: [3], total: 1, mean: 3.5 })
    expect(await turnsOf('notAnomaly=system_error&verification=light_only&quality=medium')).toEqual({ turns: [3], total: 1, mean: 3.5 })
    expect(await turnsOf('anomaly=boundary_violation')).toEqual({ turns: [], total: 0, mean: null })
  })

  it('names a merged candidate\'s turns by the capability it was merged into', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1, { newDemand: { label: 'Gift cards', goal: 'Buy a gift card.' } }), judgedTurn(2, { capabilities: [scoredCapability('Gift cards')] })])
    const candidate = (await ctx.flywheelStoreAgents.capabilities('alpha')).find(capability => capability.kind === 'candidate')
    const before = await get<StudioFlywheelTurnList>(TURNS)
    await ctx.flywheelStoreAgents.mergeDemand('alpha', { sourceCapabilityId: candidate?.capabilityId ?? '', targetCapabilityId: 'skill-refunds', now: MORNING })

    const after = await get<StudioFlywheelTurnList>(`${TURNS}&capabilityId=skill-refunds`)

    expect(before.body.rows[0]).toMatchObject({ turn: 2, capabilityId: candidate?.capabilityId, capabilityName: 'Gift cards' })
    expect(after.body.rows).toMatchObject([{ turn: 2, capabilityId: 'skill-refunds', capabilityName: 'Refunds' }])
  })

  it('refuses a value a condition does not know, a flag that is not 1, a malformed span, and an agent the store does not know', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    const answers = await Promise.all([
      `${TURNS}&stage=nowhere`, `${TURNS}&quality=best`, `${TURNS}&anomaly=odd`, `${TURNS}&clarification=true`, `${TURNS}&handoff=0`, `${TURNS}&search=`,
      'flywheel/evaluations?agent=alpha&from=2026-03-10', `${TURNS}&offset=-1`,
    ].map(path => get<{ error: { code: string; message: string } }>(path)))
    const unknownAgent = await get(`flywheel/evaluations?agent=beta&${ONE_DAY}`)

    expect(answers.map(answer => [answer.status, answer.body.error.code])).toEqual(Array.from({ length: 8 }, () => [400, 'invalid_request']))
    expect(answers[0]?.body.error.message).toContain('stage')
    expect(answers[3]?.body.error.message).toBe('clarification is a flag: send it as 1, or leave it out')
    expect(unknownAgent).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
  })

  it('answers an editor each turn\'s latest judged review turn and lists by review, and a viewer neither', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2), judgedTurn(3)])
    const bad = await reviewTurn(ctx, 1)
    const fair = await reviewTurn(ctx, 2, { verdict: 'fair' })
    await ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: bad.id, state: 'confirmed', actor: 'root' }, MORNING + 40 * MINUTE_MS)

    const editor = await get<StudioFlywheelTurnList>(TURNS, 'admin')
    const pending = await get<StudioFlywheelTurnList>(`${TURNS}&review=pending`, 'admin')
    const unreviewed = await get<StudioFlywheelTurnList>(`${TURNS}&review=none`, 'admin')
    const viewer = await get<StudioFlywheelTurnList>(TURNS)
    const viewerByReview = await get(`${TURNS}&review=pending`)

    expect(editor.body.rows.map(row => [row.turn, row.review])).toEqual([
      [3, null],
      [2, { issueId: fair.id, verdict: 'fair', confirmState: 'pending' }],
      [1, { issueId: bad.id, verdict: 'bad', confirmState: 'confirmed' }],
    ])
    expect(pending.body.rows.map(row => row.turn)).toEqual([2])
    expect(unreviewed.body.rows.map(row => row.turn)).toEqual([3])
    expect(viewer.body.rows.map(row => row.review)).toEqual([null, null, null])
    expect(JSON.stringify(viewer.body)).not.toContain(bad.id)
    expect(viewerByReview).toMatchObject({ status: 403, body: { error: { code: 'forbidden' } } })
  })
})

describe('flywheel/turn', () => {
  const TURN = 'flywheel/turn?agent=alpha&session=s1&turn=1'

  it('answers the turn\'s evaluation with its long text and its capability\'s name, and its question from the session log', async () => {
    const { ctx, studio, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await storeStudioSession(studio, 's1', 'Where is my order?', 'u1')
    await recordJudgedTurns(ctx, [judgedTurn(1, { capabilities: [scoredCapability('Order lookup', 2)], score: 2, verdict: 'bad' })])

    const { status, body } = await get<StudioFlywheelTurnDetail>(TURN)

    expect(status).toBe(200)
    expect(body).toMatchObject({
      evaluation: {
        agentId: 'alpha', sessionId: 's1', turn: 1, day: DAY, score: 2, verdict: 'bad', capabilityId: 'skill-orders', capabilityName: 'Order lookup', revision: 1,
        stamp: { model: 'mock/judge', rubricVersion: '1', promptVersion: '1' },
        detail: { summary: 'The agent answered question 1.', evidence: [{ seq: 3, role: 'assistant', excerpt: 'Here is the answer.' }] },
      },
      question: 'Where is my order?',
      reply: '',
      sessionMissing: false,
      issue: null,
    })
    expect(body.evaluation).not.toHaveProperty('evidence')
  })

  it('answers no evaluation for a turn never scored, no long text once it is purged, and says when the session log is gone', async () => {
    const { ctx, studio, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await storeStudioSession(studio, 's1', 'Where is my order?', 'u1')
    await recordJudgedTurns(ctx, [judgedTurn(1, {}, { sessionId: 'gone' })])
    await ctx.flywheelStore.purgeExpired(MORNING + 91 * DAY_MS, 90)

    const unscored = await get<StudioFlywheelTurnDetail>(TURN)
    const withoutLog = await get<StudioFlywheelTurnDetail>('flywheel/turn?agent=alpha&session=gone&turn=1')

    expect(unscored.body).toEqual({ evaluation: null, question: 'Where is my order?', reply: '', sessionMissing: false, issue: null })
    expect(withoutLog.body).toMatchObject({ evaluation: { sessionId: 'gone', verdict: 'good', capabilityName: null, detail: null }, question: null, reply: null, sessionMissing: true, issue: null })
  })

  it('answers an editor the review turn named, with its review\'s name, and a viewer none even when one is named', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2)])
    const issue = await reviewTurn(ctx, 1)
    const other = await reviewTurn(ctx, 2)

    const editor = await get<StudioFlywheelTurnDetail>(`${TURN}&issue=${issue.id}`, 'admin')
    const viewer = await get<StudioFlywheelTurnDetail>(`${TURN}&issue=${issue.id}`)
    const ofAnotherTurn = await get(`${TURN}&issue=${other.id}`, 'admin')
    const unknown = await get(`${TURN}&issue=nothing`, 'admin')

    expect(editor.body.issue).toMatchObject({ id: issue.id, reviewId: issue.reviewId, reviewName: 'Review of turn 1', caseFile: null, sessionId: 's1', turn: 1, verdict: 'bad', status: 'open', review: { summary: 'The agent answered another question.' } })
    expect(viewer).toMatchObject({ status: 200, body: { evaluation: { turn: 1 }, issue: null } })
    expect(JSON.stringify(viewer.body)).not.toContain(issue.id)
    expect(ofAnotherTurn).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(unknown).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
  })

  it('answers an editor the turn\'s latest review turn when none is named, and none for a turn no review holds', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2)])
    await reviewTurn(ctx, 1, {}, MORNING + 30 * MINUTE_MS)
    const latest = await reviewTurn(ctx, 1, { verdict: 'fair' }, MORNING + 40 * MINUTE_MS)

    const reviewed = await get<StudioFlywheelTurnDetail>(TURN, 'admin')
    const unreviewed = await get<StudioFlywheelTurnDetail>('flywheel/turn?agent=alpha&session=s1&turn=2', 'admin')

    expect(reviewed.body.issue).toMatchObject({ id: latest.id, verdict: 'fair', reviewName: 'Review of turn 1' })
    expect(unreviewed.body.issue).toBeNull()
  })

  it('refuses a call that names no session or no turn, and an agent the store does not know', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    const answers = await Promise.all(['flywheel/turn?agent=alpha&turn=1', 'flywheel/turn?agent=alpha&session=s1', 'flywheel/turn?agent=alpha&session=s1&turn=one'].map(path => get(path)))

    expect(answers.map(answer => answer.status)).toEqual([400, 400, 400])
    expect(await get('flywheel/turn?agent=beta&session=s1&turn=1')).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
  })
})
