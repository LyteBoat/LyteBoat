/**
 * The scores the Studio's other pages show, over a real listener: every
 * agent's judged turns over a span with whether it is scored at all, and one
 * session's judged turns by turn number with the judge's summary while it is
 * kept; and the queries the endpoints refuse.
 */
import { describe, expect, it } from 'vitest'
import type { StudioFlywheelFleetSummary, StudioFlywheelSessionScores } from '@lyteboat/contracts/studio-flywheel'
import { DAY, DAY_MS, MINUTE_MS, MORNING, ONE_DAY, judgedTurn, recordJudgedTurns, scoredCapability, studioFlywheelFixture, syncFlywheelAgent } from './studio-flywheel-fixture.ts'

const SCORES = 'flywheel/agents/alpha/sessions/s1/evaluations'

describe('flywheel/fleet-summary', () => {
  it('lists every agent the store knows by id, with zeros for one without a judged turn in the span, and whether each is scored', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx, 'ghost')
    await syncFlywheelAgent(ctx, 'beta')
    await syncFlywheelAgent(ctx, 'alpha')
    await ctx.flywheelStoreAgents.update('ghost', { enabled: false })
    await recordJudgedTurns(ctx, [
      judgedTurn(1, { capabilities: [scoredCapability('Order lookup')] }),
      judgedTurn(2, { capabilities: [scoredCapability('Order lookup', 1)], score: 1, verdict: 'bad' }),
      judgedTurn(1, {}, { agentId: 'beta', sessionId: 'b1', userId: 'u2', askedAt: MORNING - DAY_MS }),
    ])

    const answer = await get<StudioFlywheelFleetSummary>(`flywheel/fleet-summary?${ONE_DAY}`)

    expect(answer.status).toBe(200)
    expect(answer.body).toMatchObject({
      fromDay: DAY, toDay: DAY, userCount: 1,
      agents: [
        { agentId: 'alpha', turnCount: 2, scoredCount: 2, lowCount: 1, evaluationEnabled: true },
        { agentId: 'beta', turnCount: 0, scoreSum: 0, scoredCount: 0, lowCount: 0, newDemandCount: 0, skills: [], evaluationEnabled: true },
        { agentId: 'ghost', turnCount: 0, scoreSum: 0, scoredCount: 0, lowCount: 0, newDemandCount: 0, skills: [], evaluationEnabled: false },
      ],
    })
    expect(answer.body.agents[0]?.skills).toMatchObject([{ skill: 'orders', name: 'Order lookup', turnCount: 2 }])
  })

  it('gives the same answer again within the reuse window when a turn was judged meanwhile, and a new one after a demand merge', async () => {
    const { ctx, get, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1, { newDemand: { label: 'Change address', goal: 'Change where an order ships.' } })])
    const candidate = (await ctx.flywheelStoreAgents.capabilities('alpha')).find(capability => capability.kind === 'candidate')
    const path = `flywheel/fleet-summary?${ONE_DAY}`
    const first = await get<StudioFlywheelFleetSummary>(path)
    await recordJudgedTurns(ctx, [judgedTurn(2)])

    const reused = await get<StudioFlywheelFleetSummary>(path)
    const merge = await post('flywheel/demands/merge', { agentId: 'alpha', sourceCapabilityId: candidate?.capabilityId, targetCapabilityId: 'skill-orders' })
    const afterMerge = await get<StudioFlywheelFleetSummary>(path)

    expect(first.body.agents[0]).toMatchObject({ turnCount: 1, newDemandCount: 1 })
    expect(reused.body).toEqual(first.body)
    expect(merge.status).toBe(200)
    expect(afterMerge.body.agents[0]).toMatchObject({ turnCount: 2 })
  })

  it('lists no agent and no user when the store knows none', async () => {
    const { get } = await studioFlywheelFixture()

    expect(await get(`flywheel/fleet-summary?${ONE_DAY}`)).toEqual({ status: 200, body: { fromDay: DAY, toDay: DAY, userCount: 0, agents: [] } })
  })

  it('refuses a malformed span, one that runs backwards, and one over 366 days as invalid', async () => {
    const { get } = await studioFlywheelFixture()

    const answers = await Promise.all([
      'flywheel/fleet-summary?from=2026-03-10', 'flywheel/fleet-summary?from=2026-03-10&to=2026-03-09', 'flywheel/fleet-summary?from=2025-03-09&to=2026-03-10',
    ].map(path => get(path)))

    expect(answers.map(answer => answer.status)).toEqual([400, 400, 400])
    expect(answers[0]?.body).toMatchObject({ error: { code: 'invalid_request' } })
  })
})

describe('flywheel/agents/:id/sessions/:sid/evaluations', () => {
  it('answers the session\'s judged turns by turn number, each with its scores and the judge\'s summary', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [
      judgedTurn(2, { score: 1.5, verdict: 'bad', boundary: 'boundary_violation', dimensionScores: { task_resolution: 1, groundedness: 2 } }),
      judgedTurn(1),
      judgedTurn(3, { score: null, verdict: 'uncertain', dimensionScores: {}, verification: 'verification_failed' }),
      judgedTurn(1, {}, { sessionId: 's2' }),
    ])

    const answer = await get<StudioFlywheelSessionScores>(SCORES)

    expect(answer).toEqual({
      status: 200,
      body: {
        total: 3,
        evaluations: [
          { turn: 1, score: 4.6, verdict: 'good', boundary: 'in_scope', verification: 'light_only', dimensionScores: { task_resolution: 5, groundedness: 4, skill_match: 5 }, summary: 'The agent answered question 1.', evaluatedAt: MORNING + 2 * MINUTE_MS },
          { turn: 2, score: 1.5, verdict: 'bad', boundary: 'boundary_violation', verification: 'light_only', dimensionScores: { task_resolution: 1, groundedness: 2 }, summary: 'The agent answered question 2.', evaluatedAt: MORNING + 3 * MINUTE_MS },
          { turn: 3, score: null, verdict: 'uncertain', boundary: 'in_scope', verification: 'verification_failed', dimensionScores: {}, summary: 'The agent answered question 3.', evaluatedAt: MORNING + 4 * MINUTE_MS },
        ],
      },
    })
  })

  it('answers the scores without a summary once the long text was purged', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1)])
    await ctx.flywheelStore.purgeExpired(MORNING + 100 * DAY_MS, 90)

    const { body } = await get<StudioFlywheelSessionScores>(SCORES)

    expect(body.evaluations).toEqual([
      { turn: 1, score: 4.6, verdict: 'good', boundary: 'in_scope', verification: 'light_only', dimensionScores: { task_resolution: 5, groundedness: 4, skill_match: 5 }, evaluatedAt: MORNING + 2 * MINUTE_MS },
    ])
  })

  it('answers no score and the session\'s count past the last judged turn, and none for a session never judged', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2)])

    const skipped = await get<StudioFlywheelSessionScores>(`${SCORES}?offset=1`)
    const past = await get(`${SCORES}?offset=2`)
    const never = await get('flywheel/agents/alpha/sessions/unknown/evaluations')

    expect(skipped.body).toMatchObject({ total: 2, evaluations: [{ turn: 1 }] })
    expect(past).toEqual({ status: 200, body: { evaluations: [], total: 2 } })
    expect(never).toEqual({ status: 200, body: { evaluations: [], total: 0 } })
  })

  it('refuses an unknown agent as not found and a malformed offset as invalid', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    expect(await get('flywheel/agents/nobody/sessions/s1/evaluations')).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(await get(`${SCORES}?offset=-1`)).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(await get(`${SCORES}?offset=first`)).toMatchObject({ status: 400 })
  })
})
