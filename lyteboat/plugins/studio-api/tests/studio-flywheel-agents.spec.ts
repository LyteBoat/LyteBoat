/**
 * The flywheel's endpoints about an agent's scoring state, over a real
 * listener: the agents the store knows with the catalog's names, an agent's
 * latest judged day and today in its time zone, a day's turns by the state
 * of their newest scoring job, the most turns of a review, and whether a
 * scoring process serves the agent, by its heartbeat; an agent the store
 * does not know and a malformed day are refused.
 */
import { describe, expect, it } from 'vitest'
import { FLYWHEEL_REVIEW_MAX_TURNS } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelAgentsAnswer, StudioFlywheelAvailability, StudioFlywheelStatus } from '@lyteboat/contracts/studio-flywheel'
import { DAY, DAY_MS, MINUTE_MS, MORNING, judgedTurn, recordJudgedTurns, studioFlywheelFixture, syncFlywheelAgent } from './studio-flywheel-fixture.ts'

const shanghaiDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })

describe('flywheel/agents', () => {
  it('lists every agent the store knows by id with the catalog\'s name, and its id when the catalog does not serve it', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await ctx.flywheelStoreAgents.sync({ agentId: 'ghost', skills: [], blockedReason: 'the agent declares no model', now: MORNING })
    await syncFlywheelAgent(ctx, 'beta')
    await syncFlywheelAgent(ctx, 'alpha')
    await ctx.flywheelStoreAgents.update('beta', { enabled: false, paused: true })

    const answer = await get<StudioFlywheelAgentsAnswer>('flywheel/agents')

    expect(answer).toEqual({
      status: 200,
      body: {
        agents: [
          { agentId: 'alpha', name: 'Alpha', evaluationEnabled: true, ready: true, served: false, monitoringPaused: false },
          { agentId: 'beta', name: 'beta', evaluationEnabled: false, ready: true, served: false, monitoringPaused: true },
          { agentId: 'ghost', name: 'ghost', evaluationEnabled: true, ready: false, notReadyReason: 'the agent declares no model', served: false, monitoringPaused: false },
        ],
      },
    })
  })

  it('says an agent is served while its scoring process\'s heartbeat is fresh, and not once it is stale', async () => {
    const { ctx, get } = await studioFlywheelFixture({ config: { flywheelWorkerStaleMs: 60_000 } })
    await syncFlywheelAgent(ctx, 'alpha')
    await syncFlywheelAgent(ctx, 'beta')
    await ctx.flywheelStoreAgents.heartbeat('alpha', { workerId: 'w1', now: Date.now() })
    await ctx.flywheelStoreAgents.heartbeat('beta', { workerId: 'w1', now: Date.now() - 61_000 })

    const { body } = await get<StudioFlywheelAgentsAnswer>('flywheel/agents')

    expect(body.agents.map(agent => [agent.agentId, agent.served])).toEqual([['alpha', true], ['beta', false]])
  })

  it('lists no agent when no scoring process has served one', async () => {
    const { get } = await studioFlywheelFixture()

    expect(await get('flywheel/agents')).toEqual({ status: 200, body: { agents: [] } })
  })
})

describe('flywheel/availability', () => {
  it('answers the agent\'s latest day with a judged turn, and today in its time zone', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2, {}, { askedAt: MORNING - DAY_MS })])
    const before = shanghaiDay.format(Date.now())

    const answer = await get<StudioFlywheelAvailability>('flywheel/availability?agent=alpha')

    expect(answer).toMatchObject({ status: 200, body: { latestDay: DAY } })
    expect([before, shanghaiDay.format(Date.now())]).toContain(answer.body.today)
  })

  it('answers no latest day when the agent has no judged turn', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    expect(await get('flywheel/availability?agent=alpha')).toMatchObject({ status: 200, body: { latestDay: null } })
  })

  it('refuses an agent the store does not know, the catalog\'s included', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    expect(await get('flywheel/availability?agent=beta')).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(await get('flywheel/availability')).toMatchObject({ status: 404 })
  })
})

describe('flywheel/status', () => {
  it('answers the agent\'s scoring state and the scoring jobs made on the day by state', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    const turns = [1, 2, 3, 4].map(turn => ({ kind: 'evaluate' as const, agentId: 'alpha', sessionId: 's1', turn }))
    await ctx.flywheelStoreJobs.enqueue(turns, MORNING)
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'alpha', sessionId: 's2', turn: 1 }], MORNING + DAY_MS)
    const claim = (): ReturnType<typeof ctx.flywheelStoreJobs.claim> =>
      ctx.flywheelStoreJobs.claim({ workerId: 'w1', now: MORNING + MINUTE_MS, leaseMs: 10 * MINUTE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000 })
    const [done, failed] = [await claim(), await claim(), await claim()]
    if (done === undefined || failed === undefined) throw new Error('no job was claimed')
    await ctx.flywheelStoreJobs.finish(done, { status: 'done', now: MORNING + 2 * MINUTE_MS, durationMs: 10, usedTokens: 0 })
    await ctx.flywheelStoreJobs.finish(failed, { status: 'failed', now: MORNING + 2 * MINUTE_MS, durationMs: 10, usedTokens: 0, errorCode: 'provider_error' })
    await ctx.flywheelStoreAgents.update('alpha', { paused: true })

    const answer = await get<StudioFlywheelStatus>(`flywheel/status?agent=alpha&day=${DAY}`)
    const nextDay = await get<StudioFlywheelStatus>('flywheel/status?agent=alpha&day=2026-03-11')

    expect(answer).toMatchObject({
      status: 200,
      body: { evaluationEnabled: true, ready: true, served: false, monitoringPaused: true, day: DAY, turnDayCounts: { completed: 1, pending: 1, running: 1, failed: 1 } },
    })
    expect(nextDay.body.turnDayCounts).toEqual({ completed: 0, pending: 1, running: 0, failed: 0 })
  })

  it('counts a turn queued for scoring twice on the day once, as the newer job stands, and falls back to the older job when the newer was cancelled', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    const claimAt = (now: number): ReturnType<typeof ctx.flywheelStoreJobs.claim> =>
      ctx.flywheelStoreJobs.claim({ workerId: 'w1', now, leaseMs: 10 * MINUTE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000 })
    await ctx.flywheelStoreJobs.enqueue([1, 2].map(turn => ({ kind: 'evaluate' as const, agentId: 'alpha', sessionId: 's1', turn })), MORNING)
    for (let finished = 0; finished < 2; finished += 1) {
      const first = await claimAt(MORNING + MINUTE_MS)
      if (first === undefined) throw new Error('no job was claimed')
      await ctx.flywheelStoreJobs.finish(first, { status: 'done', now: MORNING + 2 * MINUTE_MS, durationMs: 10, usedTokens: 0 })
    }
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'alpha', sessionId: 's1', turn: 1, batch: 'again' }], MORNING + 3 * MINUTE_MS)
    const path = `flywheel/status?agent=alpha&day=${DAY}`

    const rescoring = await get<StudioFlywheelStatus>(path)
    const second = await claimAt(MORNING + 4 * MINUTE_MS)
    if (second === undefined) throw new Error('no job was claimed')
    await ctx.flywheelStoreJobs.finish(second, { status: 'cancelled', now: MORNING + 5 * MINUTE_MS, durationMs: 10, usedTokens: 0 })
    const cancelled = await get<StudioFlywheelStatus>(path)

    expect(rescoring.body.turnDayCounts).toEqual({ completed: 1, pending: 1, running: 0, failed: 0 })
    expect(cancelled.body.turnDayCounts).toEqual({ completed: 2, pending: 0, running: 0, failed: 0 })
  })

  it('answers the most turns one deep review holds: the contract\'s ceiling, or what the deployment configures', async () => {
    const byDefault = await studioFlywheelFixture()
    const configured = await studioFlywheelFixture({ config: { flywheelReviewMaxTurns: 40 } })
    await syncFlywheelAgent(byDefault.ctx)
    await syncFlywheelAgent(configured.ctx)
    const path = `flywheel/status?agent=alpha&day=${DAY}`

    expect((await byDefault.get<StudioFlywheelStatus>(path)).body.reviewMaxTurns).toBe(FLYWHEEL_REVIEW_MAX_TURNS)
    expect((await configured.get<StudioFlywheelStatus>(path)).body.reviewMaxTurns).toBe(40)
  })

  it('says no scoring process serves the agent while jobs are queued, when its heartbeat is stale or was never written', async () => {
    const { ctx, get } = await studioFlywheelFixture({ config: { flywheelWorkerStaleMs: 60_000 } })
    await syncFlywheelAgent(ctx)
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'alpha', sessionId: 's1', turn: 1 }], MORNING)
    const path = `flywheel/status?agent=alpha&day=${DAY}`

    const never = await get<StudioFlywheelStatus>(path)
    await ctx.flywheelStoreAgents.heartbeat('alpha', { workerId: 'w1', now: Date.now() })
    const fresh = await get<StudioFlywheelStatus>(path)
    await ctx.flywheelStoreAgents.heartbeat('alpha', { workerId: 'w1', now: Date.now() - 61_000 })
    const stale = await get<StudioFlywheelStatus>(path)

    expect([never.body.served, fresh.body.served, stale.body.served]).toEqual([false, true, false])
    expect(stale.body.turnDayCounts.pending).toBe(1)
  })

  it('counts nothing on a day without scoring jobs', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    const answer = await get<StudioFlywheelStatus>('flywheel/status?agent=alpha&day=2026-01-01')

    expect(answer.body.turnDayCounts).toEqual({ completed: 0, pending: 0, running: 0, failed: 0 })
  })

  it('refuses an unknown agent as not found and a malformed day as invalid', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    expect(await get(`flywheel/status?agent=nobody&day=${DAY}`)).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(await get('flywheel/status?agent=alpha&day=2026-02-30')).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(await get('flywheel/status?agent=alpha')).toMatchObject({ status: 400 })
  })
})
