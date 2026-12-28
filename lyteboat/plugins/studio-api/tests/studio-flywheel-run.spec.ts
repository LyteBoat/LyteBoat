/**
 * The flywheel page's run controls over a real listener: a day's jobs (a
 * viewer's without the deep review's and the case draft's), the scoring
 * switch, the pause, the rate, and scoring a day again, each write audited
 * and refused to a viewer, a refusal for want of a scoring process saying
 * which want it is; and what an editor reads beside them that a viewer does
 * not, the open issues of an agent's status and each agent's issues in the
 * fleet summary.
 */
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelAgentState } from '@lyteboat/contracts/flywheel'
import { STUDIO_FLYWHEEL_JOBS_LIMIT, type StudioFlywheelAgent, type StudioFlywheelFleetSummary, type StudioFlywheelJobList, type StudioFlywheelReassessAnswer, type StudioFlywheelStatus, type StudioFlywheelUnscorableAnswer } from '@lyteboat/contracts/studio-flywheel'
import { DAY, DAY_MS, HOUR_MS, MINUTE_MS, MORNING, ONE_DAY, judgedTurn, recordJudgedTurns, studioFlywheelFixture, syncFlywheelAgent, turnMetric, writeTurnMetrics } from './studio-flywheel-fixture.ts'
import { reviewJudgedTurns, serveFlywheelAgent } from './studio-flywheel-review-fixture.ts'

const shanghaiDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
const CONTROLS: [string, Record<string, unknown>][] = [
  ['flywheel/agents/evaluation', { enabled: false }],
  ['flywheel/monitoring', { paused: true }],
  ['flywheel/budget/rate', { rateTier: 'x2' }],
  ['flywheel/days/reassess', { day: DAY }],
]

/** The store's state of `alpha`. */
async function storedAlpha(ctx: Context): Promise<FlywheelAgentState | undefined> {
  return (await ctx.flywheelStoreAgents.list(MORNING)).find(agent => agent.agentId === 'alpha')
}

describe('flywheel/jobs', () => {
  it('lists the jobs queued on the day newest first, each with its turn\'s question where the turn\'s evaluation keeps one', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1)])
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'alpha', sessionId: 's1', turn: 9 }], MORNING - DAY_MS)
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'alpha', sessionId: 's1', turn: 1, batch: 'again' }], MORNING)
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'alpha', sessionId: 's1', turn: 2 }], MORNING + MINUTE_MS)
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'report', agentId: 'alpha', day: DAY, revision: 1 }], MORNING + 2 * MINUTE_MS)
    await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now: MORNING + 3 * MINUTE_MS, leaseMs: MINUTE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['report'] })
    const waiting = { status: 'queued', attempts: 0, durationMs: null, usedTokens: 0, errorCode: null }

    const all = await get<StudioFlywheelJobList>(`flywheel/jobs?agent=alpha&day=${DAY}`)
    const running = await get<StudioFlywheelJobList>(`flywheel/jobs?agent=alpha&day=${DAY}&status=running`)
    const failed = await get<StudioFlywheelJobList>(`flywheel/jobs?agent=alpha&day=${DAY}&status=failed`)

    expect(all).toEqual({
      status: 200,
      body: {
        truncated: false,
        jobs: [
          { id: expect.any(String), kind: 'report', sessionId: null, turn: null, question: null, ...waiting, status: 'running', attempts: 1 },
          { id: expect.any(String), kind: 'evaluate', sessionId: 's1', turn: 2, question: null, ...waiting },
          { id: expect.any(String), kind: 'evaluate', sessionId: 's1', turn: 1, question: 'question 1', ...waiting },
        ],
      },
    })
    expect(running.body.jobs.map(job => job.kind)).toEqual(['report'])
    expect(failed.body).toEqual({ truncated: false, jobs: [] })
  })

  it('lists a viewer the scoring and report jobs only, and an editor the deep review\'s and the case draft\'s too', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await ctx.flywheelStoreJobs.enqueue([
      { kind: 'evaluate', agentId: 'alpha', sessionId: 's1', turn: 1 },
      { kind: 'report', agentId: 'alpha', day: DAY, revision: 1 },
      { kind: 'review', agentId: 'alpha', sessionId: 's1', turn: 2, reviewId: 'r1' },
      { kind: 'draft', agentId: 'alpha', sessionId: 's1', turn: 3, reviewId: 'r1', batch: 'b1' },
    ], MORNING)
    const path = `flywheel/jobs?agent=alpha&day=${DAY}`

    const viewer = await get<StudioFlywheelJobList>(path)
    const viewerQueued = await get<StudioFlywheelJobList>(`${path}&status=queued`)
    const editor = await get<StudioFlywheelJobList>(path, 'admin')

    expect(viewer.body.jobs.map(job => job.kind).sort()).toEqual(['evaluate', 'report'])
    expect(viewer.body.jobs.map(job => job.turn)).not.toContain(2)
    expect(viewerQueued.body.jobs.map(job => job.kind).sort()).toEqual(['evaluate', 'report'])
    expect(viewer.body.truncated).toBe(false)
    expect(editor.body.jobs.map(job => job.kind).sort()).toEqual(['draft', 'evaluate', 'report', 'review'])
  })

  it('says the list is cut short when more jobs were queued on the day than it holds, and not when it holds them all', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    const turns = Array.from({ length: STUDIO_FLYWHEEL_JOBS_LIMIT }, (_, turn) => ({ kind: 'evaluate' as const, agentId: 'alpha', sessionId: 's1', turn }))
    await ctx.flywheelStoreJobs.enqueue(turns, MORNING)
    const path = `flywheel/jobs?agent=alpha&day=${DAY}`

    const whole = await get<StudioFlywheelJobList>(path)
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'alpha', sessionId: 's2', turn: 1 }], MORNING + MINUTE_MS)
    const cut = await get<StudioFlywheelJobList>(path)

    expect([whole.body.jobs.length, whole.body.truncated]).toEqual([STUDIO_FLYWHEEL_JOBS_LIMIT, false])
    expect([cut.body.jobs.length, cut.body.truncated]).toEqual([STUDIO_FLYWHEEL_JOBS_LIMIT, true])
  })

  it('refuses a status no job has, a malformed day, and an agent the store does not know', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    const unknownStatus = await get<{ error: { message: string } }>(`flywheel/jobs?agent=alpha&day=${DAY}&status=lost`)

    expect(unknownStatus).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(unknownStatus.body.error.message).toBe('status must be one of queued, running, done, failed, cancelled')
    expect(await get('flywheel/jobs?agent=alpha&day=10-03-2026')).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(await get('flywheel/jobs?agent=alpha')).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(await get(`flywheel/jobs?agent=beta&day=${DAY}`)).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
  })
})

describe('the scoring controls', () => {
  it('turn an agent\'s scoring off and on again, answer the agent as it stands, and record each change', async () => {
    const { ctx, post, audit } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    const off = await post<StudioFlywheelAgent>('flywheel/agents/evaluation', { agentId: 'alpha', enabled: false })
    const storedOff = await storedAlpha(ctx)
    const on = await post<StudioFlywheelAgent>('flywheel/agents/evaluation', { agentId: 'alpha', enabled: true })

    expect(off).toEqual({ status: 200, body: { agentId: 'alpha', name: 'Alpha', evaluationEnabled: false, ready: true, served: false, monitoringPaused: false } })
    expect(storedOff?.enabled).toBe(false)
    expect(on.body).toMatchObject({ agentId: 'alpha', evaluationEnabled: true })
    expect((await storedAlpha(ctx))?.enabled).toBe(true)
    expect(audit().filter(line => line['action'] === 'flywheel.scoring.set')).toMatchObject([
      { actor: 'root', agentId: 'alpha', enabled: false },
      { actor: 'root', agentId: 'alpha', enabled: true },
    ])
  })

  it('hold an agent\'s scoring and set its rate, and record each change', async () => {
    const { ctx, get, post, audit } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await serveFlywheelAgent(ctx)

    const paused = await post<StudioFlywheelAgent>('flywheel/monitoring', { agentId: 'alpha', paused: true })
    const faster = await post<StudioFlywheelAgent>('flywheel/budget/rate', { agentId: 'alpha', rateTier: 'x4' })
    const status = await get<StudioFlywheelStatus>(`flywheel/status?agent=alpha&day=${DAY}`)

    expect(paused).toEqual({ status: 200, body: { agentId: 'alpha', name: 'Alpha', evaluationEnabled: true, ready: true, served: true, monitoringPaused: true } })
    expect(faster).toMatchObject({ status: 200, body: { agentId: 'alpha', monitoringPaused: true } })
    expect(status.body).toMatchObject({ monitoringPaused: true, rateTier: 'x4' })
    expect(audit().filter(line => line['action'] === 'flywheel.scoring.set')).toMatchObject([
      { actor: 'root', agentId: 'alpha', paused: true },
      { actor: 'root', agentId: 'alpha', rateTier: 'x4' },
    ])
  })

  it('refuse a viewer on every write, and change and record nothing', async () => {
    const { ctx, studio, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await serveFlywheelAgent(ctx)
    writeTurnMetrics(studio, [turnMetric(MORNING)])

    const answers = []
    for (const [path, change] of CONTROLS) answers.push(await post(path, { agentId: 'alpha', ...change }, 'viewer'))

    expect(answers.map(answer => answer.status)).toEqual([403, 403, 403, 403])
    expect(await storedAlpha(ctx)).toMatchObject({ enabled: true, paused: false, rateTier: 'adaptive' })
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).total).toBe(0)
    expect(existsSync(join(studio.studioDir, 'audit.jsonl'))).toBe(false)
  })

  it('refuse an agent the flywheel does not know, and a body that is not the change', async () => {
    const { ctx, studio, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    const unknown = []
    for (const [path, change] of CONTROLS) unknown.push(await post(path, { agentId: 'beta', ...change }))
    const malformed = await Promise.all([
      post('flywheel/agents/evaluation', { agentId: 'alpha', enabled: 'no' }),
      post('flywheel/agents/evaluation', { agentId: 'alpha', enabled: true, paused: true }),
      post('flywheel/monitoring', { agentId: 'alpha' }),
      post('flywheel/budget/rate', { agentId: 'alpha', rateTier: 'x8' }),
      post('flywheel/days/reassess', { agentId: 'alpha', day: '10-03-2026' }),
    ])

    expect(unknown.map(answer => answer.status)).toEqual([404, 404, 404, 404])
    expect(malformed.map(answer => answer.status)).toEqual([400, 400, 400, 400, 400])
    expect(existsSync(join(studio.studioDir, 'audit.jsonl'))).toBe(false)
  })
})

describe('flywheel/days/reassess', () => {
  it('queues one scoring job under one batch for each turn of the day an end user asked and did not cancel, and records it', async () => {
    const { ctx, studio, post, audit } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await serveFlywheelAgent(ctx)
    writeTurnMetrics(studio, [
      turnMetric(MORNING, { turn: 1 }),
      turnMetric(MORNING + MINUTE_MS, { turn: 2, outcome: 'errored' }),
      turnMetric(MORNING + 2 * MINUTE_MS, { turn: 3, outcome: 'aborted' }),
      turnMetric(MORNING + 3 * MINUTE_MS, { turn: 4, owner: { kind: 'operator', id: 'root' } }),
      turnMetric(MORNING + 4 * MINUTE_MS, { turn: 5, agentId: 'beta' }),
      turnMetric(MORNING - DAY_MS, { turn: 6 }),
    ])

    const first = await post<StudioFlywheelReassessAnswer>('flywheel/days/reassess', { agentId: 'alpha', day: DAY })
    const second = await post<StudioFlywheelReassessAnswer>('flywheel/days/reassess', { agentId: 'alpha', day: DAY })

    expect(first).toEqual({ status: 200, body: { batch: expect.stringMatching(/^[0-9a-f]{32}$/u), queued: 2 } })
    expect(second.body.queued).toBe(2)
    expect(second.body.batch).not.toBe(first.body.batch)
    const { jobs } = await ctx.flywheelStoreJobs.list({ kinds: ['evaluate'], limit: 10 })
    const targets = jobs.map(job => job.target)
    expect(targets).toHaveLength(4)
    for (const turn of [1, 2]) {
      expect(targets).toContainEqual({ kind: 'evaluate', agentId: 'alpha', sessionId: 's1', turn, batch: first.body.batch })
      expect(targets).toContainEqual({ kind: 'evaluate', agentId: 'alpha', sessionId: 's1', turn, batch: second.body.batch })
    }
    expect(audit().filter(line => line['action'] === 'flywheel.day.reassess')).toMatchObject([
      { actor: 'root', agentId: 'alpha', day: DAY, batch: first.body.batch, queued: 2 },
      { actor: 'root', agentId: 'alpha', day: DAY, batch: second.body.batch, queued: 2 },
    ])
  })

  it('leaves the day\'s progress counting each turn once, as its newest scoring job stands, after the day is scored again', async () => {
    const { ctx, studio, get, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await serveFlywheelAgent(ctx)
    const asked = Date.now()
    const today = shanghaiDay.format(asked)
    writeTurnMetrics(studio, [1, 2, 3].map(turn => turnMetric(asked + turn, { turn })))
    await ctx.flywheelStoreJobs.enqueue([1, 2, 3].map(turn => ({ kind: 'evaluate' as const, agentId: 'alpha', sessionId: 's1', turn })), asked)
    const finishNext = async (status: 'done' | 'failed'): Promise<void> => {
      const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now: Date.now(), leaseMs: MINUTE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['evaluate'] })
      if (claim === undefined) throw new Error('no scoring job is queued')
      await ctx.flywheelStoreJobs.finish(claim, { status, now: Date.now(), durationMs: 10, usedTokens: 0, ...status === 'failed' ? { errorCode: 'provider_error' } : {} })
    }
    await finishNext('done')
    await finishNext('done')
    await finishNext('failed')
    const path = `flywheel/status?agent=alpha&day=${today}`
    const before = await get<StudioFlywheelStatus>(path)

    const again = await post<StudioFlywheelReassessAnswer>('flywheel/days/reassess', { agentId: 'alpha', day: today })
    const queued = await get<StudioFlywheelStatus>(path)
    await finishNext('done')
    const underWay = await get<StudioFlywheelStatus>(path)

    expect(again.body.queued).toBe(3)
    expect(before.body.turnDayCounts).toEqual({ completed: 2, pending: 0, running: 0, failed: 1 })
    expect(queued.body.turnDayCounts).toEqual({ completed: 0, pending: 3, running: 0, failed: 0 })
    expect(underWay.body.turnDayCounts).toEqual({ completed: 1, pending: 2, running: 0, failed: 0 })
  })

  it('queues nothing, and says so, for a day whose turns were all cancelled', async () => {
    const { ctx, studio, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await serveFlywheelAgent(ctx)
    writeTurnMetrics(studio, [turnMetric(MORNING, { outcome: 'aborted' })])

    const answer = await post<StudioFlywheelReassessAnswer>('flywheel/days/reassess', { agentId: 'alpha', day: DAY })

    expect(answer).toMatchObject({ status: 200, body: { queued: 0 } })
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).total).toBe(0)
  })

  it('is refused as precondition_failed, with nothing queued or recorded, when no scoring process serves the agent, its scoring is off, or the turn metrics do not read', async () => {
    const { ctx, studio, post } = await studioFlywheelFixture({ config: { flywheelWorkerStaleMs: 60_000 } })
    await syncFlywheelAgent(ctx)
    writeTurnMetrics(studio, [turnMetric(MORNING - DAY_MS)])
    const reassess = (): ReturnType<typeof post<{ error: { message: string; reason?: string } }>> => post('flywheel/days/reassess', { agentId: 'alpha', day: DAY })

    const never = await reassess()
    await ctx.flywheelStoreAgents.heartbeat('alpha', { workerId: 'w1', now: Date.now() - 61_000 })
    const stale = await reassess()
    await serveFlywheelAgent(ctx)
    await ctx.flywheelStoreAgents.update('alpha', { enabled: false })
    const off = await reassess()
    await ctx.flywheelStoreAgents.update('alpha', { enabled: true })
    mkdirSync(join(studio.metricsDir, `${DAY}.jsonl`))
    const unread = await reassess()

    expect([never, stale, off, unread].map(answer => [answer.status, answer.body])).toEqual(Array.from({ length: 4 }, () => [412, { error: expect.objectContaining({ code: 'precondition_failed' }) }]))
    expect(never.body.error.message).toContain('no scoring process serves agent alpha')
    expect(off.body.error.message).toContain('scoring is turned off for agent alpha')
    expect(unread.body.error.message).toBe(`the turn metrics of alpha for ${DAY} did not read, so no turn was queued`)
    expect([never, stale, off, unread].map(answer => answer.body.error.reason)).toEqual(['not_served', 'not_served', 'scoring_off', undefined])
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).total).toBe(0)
    expect(existsSync(join(studio.studioDir, 'audit.jsonl'))).toBe(false)
  })

  it('says in the refusal\'s body that the agent has no model to be judged with, before it says no scoring process serves it', async () => {
    const { ctx, post } = await studioFlywheelFixture()
    await ctx.flywheelStoreAgents.sync({ agentId: 'alpha', skills: [], blockedReason: 'no judging model', now: MORNING })

    const answer = await post<StudioFlywheelUnscorableAnswer>('flywheel/days/reassess', { agentId: 'alpha', day: DAY })

    expect(answer).toEqual({ status: 412, body: { error: { code: 'precondition_failed', message: 'agent alpha cannot be judged: no judging model', reason: 'no_judge_model' } } })
  })

  it('is refused as invalid for a day after the agent\'s today, and takes today', async () => {
    const { ctx, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await serveFlywheelAgent(ctx)
    // Two days ahead stays a day after today when the test runs across the zone's midnight.
    const later = shanghaiDay.format(Date.now() + 2 * DAY_MS)

    const refused = await post<{ error: { message: string } }>('flywheel/days/reassess', { agentId: 'alpha', day: later })
    const taken = await post('flywheel/days/reassess', { agentId: 'alpha', day: shanghaiDay.format(Date.now()) })

    expect(refused).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(refused.body.error.message).toContain(`day ${later} has not begun`)
    expect(taken).toMatchObject({ status: 200, body: { queued: 0 } })
  })
})

describe('what an editor reads of the issues beside the run', () => {
  it('flywheel/status answers how many issues nobody decided about to an editor, and none to a viewer', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2), judgedTurn(3), judgedTurn(4)])
    const path = `flywheel/status?agent=alpha&day=${DAY}`
    const before = await get<StudioFlywheelStatus>(path, 'admin')
    const { ids } = await reviewJudgedTurns(ctx, [{}, { verdict: 'fair' }, { verdict: 'good' }, 'waiting'])
    const reviewed = await get<StudioFlywheelStatus>(path, 'admin')
    await ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: ids.get(1) ?? '', state: 'confirmed', actor: 'root' }, Date.now())

    const decided = await get<StudioFlywheelStatus>(path, 'admin')
    const viewer = await get<StudioFlywheelStatus>(path)

    expect([before.body.openIssues, reviewed.body.openIssues, decided.body.openIssues]).toEqual([0, 2, 1])
    expect(viewer).toMatchObject({ status: 200, body: { day: DAY, openIssues: null } })
  })

  it('flywheel/fleet-summary answers each agent\'s issues to an editor and none to a viewer, and never one\'s reused answer to the other', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await syncFlywheelAgent(ctx, 'beta')
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2), judgedTurn(3)])
    const { ids } = await reviewJudgedTurns(ctx, [{}, { verdict: 'uncertain' }, { verdict: 'good' }])
    await ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: ids.get(1) ?? '', state: 'confirmed', actor: 'root' }, MORNING + HOUR_MS)
    const path = `flywheel/fleet-summary?${ONE_DAY}`

    const viewerFirst = await get<StudioFlywheelFleetSummary>(path)
    const editor = await get<StudioFlywheelFleetSummary>(path, 'admin')
    const viewerAgain = await get<StudioFlywheelFleetSummary>(path)

    expect(viewerFirst.body.agents.map(agent => [agent.agentId, agent.issues])).toEqual([['alpha', null], ['beta', null]])
    expect(editor.body.agents.map(agent => [agent.agentId, agent.issues])).toEqual([
      ['alpha', { open: 1, confirmed: 1, fixed: 0, awaitingCase: 1, handledInWindow: 1, convertedInWindow: 0 }],
      ['beta', { open: 0, confirmed: 0, fixed: 0, awaitingCase: 0, handledInWindow: 0, convertedInWindow: 0 }],
    ])
    expect(editor.body.agents[0]).toMatchObject({ turnCount: 3, scoredCount: 3 })
    expect(viewerAgain.body).toEqual(viewerFirst.body)
  })

  it('flywheel/fleet-summary shows an editor a decision made through the Studio at once, and what another process wrote once its reuse ends', async () => {
    const { ctx, get, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2), judgedTurn(3)])
    const { ids } = await reviewJudgedTurns(ctx, [{}, { verdict: 'uncertain' }, { verdict: 'fair' }])
    const path = `flywheel/fleet-summary?${ONE_DAY}`
    const openOf = async (): Promise<number | undefined> => (await get<StudioFlywheelFleetSummary>(path, 'admin')).body.agents.find(agent => agent.agentId === 'alpha')?.issues?.open

    const before = await openOf()
    await ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: ids.get(1) ?? '', state: 'confirmed', actor: 'w1' }, Date.now())
    const afterAnotherProcess = await openOf()
    await post(`flywheel/issues/${ids.get(2) ?? ''}/confirm`, { agentId: 'alpha', state: 'rejected' })
    const afterDecision = await openOf()

    expect([before, afterAnotherProcess, afterDecision]).toEqual([3, 3, 1])
  })
})
