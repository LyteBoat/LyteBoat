/**
 * The `flywheelStoreJobs` service: what makes a job unique, which job a claim
 * takes, the token budget a claim must fit in, and how a lease ends.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { FLYWHEEL_JOB_EXPIRED_ERROR_CODE } from '@lyteboat/contracts/flywheel'
import type { FlywheelJobClaim, FlywheelJobTarget } from '@lyteboat/contracts/flywheel'
import type { FlywheelJobClaimRequest } from '@lyteboat/flywheel-store/jobs'
import { DAY_MS, MINUTE_MS, MORNING, flywheelDatabaseFile, mountFlywheelStore, syncHelper } from './fixtures/flywheel-store-host.ts'

const evaluate = (turn: number, agentId = 'helper'): FlywheelJobTarget => ({ kind: 'evaluate', agentId, sessionId: 's1', turn })

const request = (overrides: Partial<FlywheelJobClaimRequest> = {}): FlywheelJobClaimRequest =>
  ({ workerId: 'w1', now: MORNING, leaseMs: 120_000, reserveTokens: 20_000, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, ...overrides })

async function mustClaim(ctx: Context, overrides: Partial<FlywheelJobClaimRequest> = {}): Promise<FlywheelJobClaim> {
  const claim = await ctx.flywheelStoreJobs.claim(request(overrides))
  if (claim === undefined) throw new Error('nothing was claimed')
  return claim
}

async function hostWithHelper(): Promise<Context> {
  const ctx = await mountFlywheelStore(flywheelDatabaseFile())
  await syncHelper(ctx)
  return ctx
}

describe('flywheelStoreJobs.enqueue', () => {
  test('queues one job per target and skips a target that already has one', async () => {
    const ctx = await hostWithHelper()

    const first = await ctx.flywheelStoreJobs.enqueue([evaluate(1), evaluate(2), evaluate(1)], MORNING)
    const second = await ctx.flywheelStoreJobs.enqueue([evaluate(2), evaluate(3)], MORNING + 1)

    expect([first, second]).toEqual([2, 1])
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs.map(job => job.target)).toEqual([evaluate(3), evaluate(2), evaluate(1)])
  })

  test('tells targets apart by what each kind is unique by', async () => {
    const ctx = await hostWithHelper()
    const turn = { agentId: 'helper', sessionId: 's1', turn: 1 }
    const targets: FlywheelJobTarget[] = [
      { kind: 'evaluate', ...turn },
      { kind: 'evaluate', ...turn, batch: 'b1' },
      { kind: 'evaluate', ...turn, batch: 'b2' },
      { kind: 'review', ...turn, reviewId: 'r1' },
      { kind: 'review', ...turn, reviewId: 'r2' },
      { kind: 'report', agentId: 'helper', day: '2026-03-09', revision: 1 },
      { kind: 'report', agentId: 'helper', day: '2026-03-09', revision: 2 },
    ]

    const queued = await ctx.flywheelStoreJobs.enqueue(targets, MORNING)
    const again = await ctx.flywheelStoreJobs.enqueue(targets, MORNING + 1)

    expect([queued, again]).toEqual([7, 0])
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs.map(job => job.target).toReversed()).toEqual(targets)
  })

  test('a finished job still stands for its target', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    await ctx.flywheelStoreJobs.finish(await mustClaim(ctx), { status: 'done', now: MORNING, durationMs: 1, usedTokens: 0 })

    expect(await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING + 1)).toBe(0)
  })
})

describe('flywheelStoreJobs.enqueue and the columns\' declared lengths', () => {
  test('refuses a session id of 129 characters, naming the column and its length, and queues none of the call\'s targets', async () => {
    const ctx = await hostWithHelper()

    const refused = ctx.flywheelStoreJobs.enqueue([evaluate(1), { kind: 'evaluate', agentId: 'helper', sessionId: 's'.repeat(129), turn: 1 }], MORNING)

    await expect(refused).rejects.toThrow('flywheel_jobs.session_id holds at most 128 characters, and the value to store has 129')
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).total).toBe(0)
  })

  test('queues a target whose session id has exactly 128 characters', async () => {
    const ctx = await hostWithHelper()
    const target: FlywheelJobTarget = { kind: 'evaluate', agentId: 'helper', sessionId: 's'.repeat(128), turn: 1 }

    expect(await ctx.flywheelStoreJobs.enqueue([target], MORNING)).toBe(1)
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs.map(job => job.target)).toEqual([target])
  })
})

describe('flywheelStoreJobs.claim', () => {
  test('takes review jobs before reports and reports before scoring jobs, whatever order they were queued in', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'report', agentId: 'helper', day: '2026-03-09', revision: 1 }], MORNING + 1)
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'review', agentId: 'helper', sessionId: 's1', turn: 1, reviewId: 'r1' }], MORNING + 2)

    const kinds = [await mustClaim(ctx, { now: MORNING + 3 }), await mustClaim(ctx, { now: MORNING + 3 }), await mustClaim(ctx, { now: MORNING + 3 })].map(claim => claim.job.target.kind)

    expect(kinds).toEqual(['review', 'report', 'evaluate'])
    expect(await ctx.flywheelStoreJobs.claim(request({ now: MORNING + 3 }))).toBeUndefined()
  })

  test('within one kind takes the job that may run earliest, then the one queued first', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1), evaluate(2), evaluate(3)], MORNING)
    await ctx.flywheelStoreJobs.defer(await mustClaim(ctx), { now: MORNING, runAfter: MORNING + MINUTE_MS, usedTokens: 0, countsAsAttempt: true })

    const later = { now: MORNING + 2 * MINUTE_MS }
    const turns = [await mustClaim(ctx, later), await mustClaim(ctx, later), await mustClaim(ctx, later)].map(claim => claim.job.target)

    expect(turns).toEqual([evaluate(2), evaluate(3), evaluate(1)])
  })

  test('leases the job to the worker with a fence, and leaves a job that is not due yet', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)

    const early = await ctx.flywheelStoreJobs.claim(request({ now: MORNING - 1 }))
    const claim = await mustClaim(ctx)

    expect(early).toBeUndefined()
    expect(claim).toMatchObject({ workerId: 'w1', fence: 1, leaseUntil: MORNING + 120_000, reservedTokens: 20_000, job: { target: evaluate(1), status: 'running', attempts: 1, usedTokens: 0 } })
    expect(await ctx.flywheelStoreJobs.claim(request())).toBeUndefined()
  })

  test('takes a running job again once its lease lapsed, with the next fence and one more attempt', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    await mustClaim(ctx)

    const beforeTheLeaseEnds = await ctx.flywheelStoreJobs.claim(request({ workerId: 'w2', now: MORNING + 119_999 }))
    const afterwards = await mustClaim(ctx, { workerId: 'w2', now: MORNING + 120_000 })

    expect(beforeTheLeaseEnds).toBeUndefined()
    expect(afterwards).toMatchObject({ workerId: 'w2', fence: 2, job: { attempts: 2, status: 'running' } })
  })

  test.each([
    ['is disabled', { enabled: false }],
    ['is paused', { paused: true }],
  ])('takes no job of an agent that %s, and takes it once the agent is scored again', async (_state, update) => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    await ctx.flywheelStoreAgents.update('helper', update)

    const held = await ctx.flywheelStoreJobs.claim(request())
    await ctx.flywheelStoreAgents.update('helper', { enabled: true, paused: false })

    expect(held).toBeUndefined()
    expect((await mustClaim(ctx)).job.target).toEqual(evaluate(1))
  })

  test('takes no job of an agent that cannot be scored or that the store does not know, and only jobs of the agents asked for', async () => {
    const ctx = await hostWithHelper()
    await syncHelper(ctx, 'second')
    await ctx.flywheelStoreAgents.sync({ agentId: 'blocked', skills: [], blockedReason: 'the agent declares no model', now: MORNING })
    await ctx.flywheelStoreJobs.enqueue([evaluate(1, 'blocked'), evaluate(1, 'unknown'), evaluate(1, 'helper'), evaluate(1, 'second')], MORNING)

    const none = await ctx.flywheelStoreJobs.claim(request({ agentIds: [] }))
    const asked = await mustClaim(ctx, { agentIds: ['second', 'blocked'] })
    const rest = await mustClaim(ctx)

    expect(none).toBeUndefined()
    expect([asked.job.target, rest.job.target]).toEqual([evaluate(1, 'second'), evaluate(1, 'helper')])
    expect(await ctx.flywheelStoreJobs.claim(request())).toBeUndefined()
  })

  test('takes only jobs of the kinds asked for, leaving a kind that sorts first for a process that runs it', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1), { kind: 'review', agentId: 'helper', sessionId: 's-1', turn: 1, reviewId: 'review-1' }], MORNING)

    const none = await ctx.flywheelStoreJobs.claim(request({ kinds: [] }))
    const scoring = await mustClaim(ctx, { kinds: ['evaluate'] })
    const any = await mustClaim(ctx)

    expect(none).toBeUndefined()
    expect([scoring.job.target.kind, any.job.target.kind]).toEqual(['evaluate', 'review'])
  })
})

describe('flywheelStoreJobs.claim within the token budget', () => {
  test('takes nothing once the day\'s used tokens and live reservations leave no room for the reservation', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1), evaluate(2), evaluate(3)], MORNING)
    const limits = { dailyTokenLimit: 50_000, minuteTokenLimit: 1_000_000 }
    await ctx.flywheelStoreJobs.finish(await mustClaim(ctx, limits), { status: 'done', now: MORNING, durationMs: 1, usedTokens: 15_000 })
    await mustClaim(ctx, limits)

    const overTheLimit = await ctx.flywheelStoreJobs.claim(request({ ...limits, now: MORNING + 1000 }))
    const oneTokenOver = await ctx.flywheelStoreJobs.claim(request({ ...limits, now: MORNING + 1000, reserveTokens: 15_001 }))
    const fits = await ctx.flywheelStoreJobs.claim(request({ ...limits, now: MORNING + 1000, reserveTokens: 15_000 }))

    expect(overTheLimit).toBeUndefined()
    expect(oneTokenOver).toBeUndefined()
    expect(fits?.job.target).toEqual(evaluate(3))
  })

  test('a claim that fills the daily limit exactly is taken, and the next day starts from zero in the agent\'s time zone', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1), evaluate(2), evaluate(3)], MORNING)
    const limits = { dailyTokenLimit: 20_000, minuteTokenLimit: 1_000_000 }
    const shanghaiMidnight = Date.UTC(2026, 2, 10, 16, 0, 0)

    await ctx.flywheelStoreJobs.finish(await mustClaim(ctx, limits), { status: 'done', now: MORNING, durationMs: 1, usedTokens: 20_000 })
    const sameDay = await ctx.flywheelStoreJobs.claim(request({ ...limits, now: shanghaiMidnight - 1 }))
    const nextDay = await ctx.flywheelStoreJobs.claim(request({ ...limits, now: shanghaiMidnight }))

    expect(sameDay).toBeUndefined()
    expect(nextDay?.job.target).toEqual(evaluate(2))
  })

  test('an agent out of budget is passed over, and another agent\'s later job is taken', async () => {
    const ctx = await hostWithHelper()
    await syncHelper(ctx, 'second')
    await ctx.flywheelStoreJobs.enqueue([evaluate(1), evaluate(2)], MORNING)
    await ctx.flywheelStoreJobs.enqueue([evaluate(1, 'second')], MORNING + 1)
    const limits = { dailyTokenLimit: 30_000, minuteTokenLimit: 1_000_000, now: MORNING + 2 }

    const first = await mustClaim(ctx, limits)
    const second = await mustClaim(ctx, limits)

    expect([first.job.target, second.job.target]).toEqual([evaluate(1), evaluate(1, 'second')])
    expect(await ctx.flywheelStoreJobs.claim(request(limits))).toBeUndefined()
  })

  test('a lease that lapsed gives its reservation back, and the tokens its attempt reported stay counted', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1), evaluate(2)], MORNING)
    const limits = { dailyTokenLimit: 30_000, minuteTokenLimit: 1_000_000 }
    const abandoned = await mustClaim(ctx, limits)

    const whileLeased = await ctx.flywheelStoreJobs.claim(request({ ...limits, now: MORNING + 1000 }))
    const afterLapse = await mustClaim(ctx, { ...limits, now: MORNING + 120_000, workerId: 'w2' })
    const lateReport = await ctx.flywheelStoreJobs.finish(abandoned, { status: 'done', now: MORNING + 121_000, durationMs: 121_000, usedTokens: 9000 })

    expect(whileLeased).toBeUndefined()
    expect(afterLapse.job.target).toEqual(evaluate(1))
    expect(lateReport).toBe(false)
    expect((await ctx.flywheelStoreAgents.list(MORNING + 121_000))[0]?.usedTokensToday).toBe(20_000 + 9000)
    expect(await ctx.flywheelStoreJobs.claim(request({ ...limits, now: MORNING + 121_000 }))).toBeUndefined()
    expect((await ctx.flywheelStoreJobs.list({ statuses: ['running'], limit: 10 })).jobs).toMatchObject([{ attempts: 2, usedTokens: 9000 }])
  })

  test('the rate tier multiplies the per-minute limit and leaves the daily limit as it is', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([1, 2, 3, 4, 5].map(turn => evaluate(turn)), MORNING)
    const limits = { dailyTokenLimit: 70_000, minuteTokenLimit: 30_000 }
    await mustClaim(ctx, limits)

    const adaptive = await ctx.flywheelStoreJobs.claim(request(limits))
    await ctx.flywheelStoreAgents.update('helper', { rateTier: 'x2' })
    const doubled = await ctx.flywheelStoreJobs.claim(request(limits))
    const doubledFull = await ctx.flywheelStoreJobs.claim(request(limits))
    await ctx.flywheelStoreAgents.update('helper', { rateTier: 'x4' })
    const quadrupled = await ctx.flywheelStoreJobs.claim(request(limits))
    const overTheDay = await ctx.flywheelStoreJobs.claim(request(limits))

    expect(adaptive).toBeUndefined()
    expect(doubled?.job.target).toEqual(evaluate(2))
    expect(doubledFull?.job.target).toEqual(evaluate(3))
    expect(quadrupled).toBeUndefined()
    expect(overTheDay).toBeUndefined()
  })

  test('tokens settled in an earlier minute no longer count against the per-minute limit', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1), evaluate(2), evaluate(3)], MORNING)
    const limits = { dailyTokenLimit: 1_000_000, minuteTokenLimit: 30_000 }
    await ctx.flywheelStoreJobs.finish(await mustClaim(ctx, limits), { status: 'done', now: MORNING + 1000, durationMs: 1000, usedTokens: 25_000 })

    const sameMinute = await ctx.flywheelStoreJobs.claim(request({ ...limits, now: MORNING + 59_999 }))
    const nextMinute = await ctx.flywheelStoreJobs.claim(request({ ...limits, now: MORNING + MINUTE_MS }))

    expect(sameMinute).toBeUndefined()
    expect(nextMinute?.job.target).toEqual(evaluate(2))
  })
})

describe('the token budget when reports arrive out of order', () => {
  const MIDNIGHT = MORNING + 15 * 60 * MINUTE_MS

  test('a report stamped before midnight that arrives after one of the new day counts toward the new day and does not reset it', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1), evaluate(2)], MORNING)
    const first = await mustClaim(ctx, { now: MIDNIGHT - 2000 })
    const second = await mustClaim(ctx, { now: MIDNIGHT - 2000 })

    await ctx.flywheelStoreJobs.finish(first, { status: 'done', now: MIDNIGHT + 1000, durationMs: 3000, usedTokens: 5000 })
    await ctx.flywheelStoreJobs.finish(second, { status: 'done', now: MIDNIGHT - 100, durationMs: 1900, usedTokens: 700 })

    expect((await ctx.flywheelStoreAgents.list(MIDNIGHT + 2000))[0]?.usedTokensToday).toBe(5700)
  })

  test('a report stamped in an earlier minute than the last one still counts against the current minute', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1), evaluate(2), evaluate(3)], MORNING)
    const limits = { dailyTokenLimit: 1_000_000, minuteTokenLimit: 180_000 }
    const first = await mustClaim(ctx, limits)
    const second = await mustClaim(ctx, limits)

    await ctx.flywheelStoreJobs.finish(first, { status: 'done', now: MORNING + MINUTE_MS + 1000, durationMs: 61_000, usedTokens: 150_000 })
    await ctx.flywheelStoreJobs.finish(second, { status: 'done', now: MORNING + MINUTE_MS - 100, durationMs: 59_900, usedTokens: 15_000 })

    expect(await ctx.flywheelStoreJobs.claim(request({ ...limits, now: MORNING + MINUTE_MS + 2000 }))).toBeUndefined()
    expect((await ctx.flywheelStoreJobs.claim(request({ ...limits, now: MORNING + 2 * MINUTE_MS })))?.job.target).toEqual(evaluate(3))
  })
})

describe('flywheelStoreJobs.renew', () => {
  test('extends the lease from now, so the job is not taken at the old lease\'s end', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    const claim = await mustClaim(ctx)

    const renewed = await ctx.flywheelStoreJobs.renew(claim, MORNING + 100_000, 120_000)

    expect(renewed).toEqual({ ...claim, leaseUntil: MORNING + 220_000 })
    expect(await ctx.flywheelStoreJobs.claim(request({ now: MORNING + 130_000, workerId: 'w2' }))).toBeUndefined()
  })

  test('answers undefined and changes nothing when a later lease owns the job', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    const stale = await mustClaim(ctx)
    const current = await mustClaim(ctx, { now: MORNING + 120_000, workerId: 'w2' })

    const renewed = await ctx.flywheelStoreJobs.renew(stale, MORNING + 121_000, 600_000)

    expect(renewed).toBeUndefined()
    expect((await mustClaim(ctx, { now: current.leaseUntil, workerId: 'w3' })).fence).toBe(3)
  })
})

describe('flywheelStoreJobs.renew of a lease that lapsed', () => {
  test('renews it while no later lease took the job, and its reservation counts against the budget again', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    const claim = await mustClaim(ctx)
    const lapsed = (await ctx.flywheelStoreAgents.list(MORNING + 130_000))[0]?.usedTokensToday

    const renewed = await ctx.flywheelStoreJobs.renew(claim, MORNING + 130_000, 120_000)

    expect(lapsed).toBe(0)
    expect(renewed).toEqual({ ...claim, leaseUntil: MORNING + 250_000 })
    expect((await ctx.flywheelStoreAgents.list(MORNING + 131_000))[0]?.usedTokensToday).toBe(20_000)
    expect(await ctx.flywheelStoreJobs.claim(request({ now: MORNING + 131_000, workerId: 'w2' }))).toBeUndefined()
  })

  test('answers undefined once the job was given up on', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    const claim = await mustClaim(ctx)
    await ctx.flywheelStoreJobs.abandon({ createdBefore: MORNING + 1, now: MORNING + 130_000 })

    expect(await ctx.flywheelStoreJobs.renew(claim, MORNING + 131_000, 120_000)).toBeUndefined()
  })
})

describe('flywheelStoreJobs.abandon', () => {
  const TWO_DAYS_MS = 2 * DAY_MS

  test('ends a job queued before the cut-off as failed and expired, and it is not queued again', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    const now = MORNING + TWO_DAYS_MS + 1

    const abandoned = await ctx.flywheelStoreJobs.abandon({ createdBefore: now - TWO_DAYS_MS, now })

    expect(abandoned).toBe(1)
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([{ target: evaluate(1), status: 'failed', errorCode: FLYWHEEL_JOB_EXPIRED_ERROR_CODE, endedAt: now, attempts: 0 }])
    expect(await ctx.flywheelStoreJobs.claim(request({ now }))).toBeUndefined()
    expect(await ctx.flywheelStoreJobs.enqueue([evaluate(1)], now)).toBe(0)
  })

  test('ends a deferred job that is not due yet, since it is queued all the same', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    const now = MORNING + TWO_DAYS_MS + 1
    await ctx.flywheelStoreJobs.defer(await mustClaim(ctx), { now: MORNING + 1000, runAfter: now + DAY_MS, usedTokens: 0, errorCode: 'material_pending', countsAsAttempt: false })

    expect(await ctx.flywheelStoreJobs.abandon({ createdBefore: now - TWO_DAYS_MS, now })).toBe(1)
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([{ status: 'failed', errorCode: 'expired' }])
  })

  test('leaves an old job that runs under a live lease to its attempt', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    const now = MORNING + TWO_DAYS_MS + 1
    const claim = await mustClaim(ctx, { now: now - 1000 })

    const abandoned = await ctx.flywheelStoreJobs.abandon({ createdBefore: now - TWO_DAYS_MS, now })

    expect(abandoned).toBe(0)
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([{ status: 'running' }])
    expect(await ctx.flywheelStoreJobs.finish(claim, { status: 'done', now: now + 1000, durationMs: 2000, usedTokens: 100 })).toBe(true)
  })

  test('ends an old job whose lease lapsed, and refuses the late end of its attempt but counts its tokens', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    const now = MORNING + TWO_DAYS_MS + 1
    const claim = await mustClaim(ctx, { now: now - 120_000 })

    const abandoned = await ctx.flywheelStoreJobs.abandon({ createdBefore: now - TWO_DAYS_MS, now })
    const lateEnd = await ctx.flywheelStoreJobs.finish(claim, { status: 'done', now: now + 1000, durationMs: 121_000, usedTokens: 4000 })

    expect(abandoned).toBe(1)
    expect(lateEnd).toBe(false)
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([{ status: 'failed', errorCode: 'expired', endedAt: now, attempts: 1, usedTokens: 4000 }])
    expect((await ctx.flywheelStoreAgents.list(now + 1000))[0]?.usedTokensToday).toBe(4000)
  })

  test('leaves a job created at the cut-off or later, and every job that already ended', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    await ctx.flywheelStoreJobs.finish(await mustClaim(ctx), { status: 'cancelled', now: MORNING + 1000, durationMs: 1000, usedTokens: 0, errorCode: 'turn_missing' })
    await ctx.flywheelStoreJobs.enqueue([evaluate(2)], MORNING + 5000)
    const now = MORNING + TWO_DAYS_MS + 5000

    const abandoned = await ctx.flywheelStoreJobs.abandon({ createdBefore: now - TWO_DAYS_MS, now })

    expect(abandoned).toBe(0)
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([
      { target: evaluate(2), status: 'queued' },
      { target: evaluate(1), status: 'cancelled', errorCode: 'turn_missing', endedAt: MORNING + 1000 },
    ])
  })
})

describe('flywheelStoreJobs.finish', () => {
  test.each(['done', 'failed', 'cancelled'] as const)('ends the job %s with its duration, tokens, and error code', async (status) => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    const claim = await mustClaim(ctx)

    const ended = await ctx.flywheelStoreJobs.finish(claim, { status, now: MORNING + 5000, durationMs: 5000, usedTokens: 1200, ...(status === 'failed' ? { errorCode: 'invalid_output' } : {}) })

    expect(ended).toBe(true)
    const { jobs } = await ctx.flywheelStoreJobs.list({ limit: 10 })
    expect(jobs).toEqual([{
      id: claim.job.id, target: evaluate(1), status, attempts: 1, runAfter: MORNING, createdAt: MORNING, endedAt: MORNING + 5000, durationMs: 5000, usedTokens: 1200,
      ...(status === 'failed' ? { errorCode: 'invalid_output' } : {}),
    }])
    expect(await ctx.flywheelStoreJobs.claim(request({ now: MORNING + DAY_MS }))).toBeUndefined()
  })

  test('does not end the job when a later lease owns it', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    const stale = await mustClaim(ctx)
    const current = await mustClaim(ctx, { now: MORNING + 120_000, workerId: 'w2' })

    const ended = await ctx.flywheelStoreJobs.finish(stale, { status: 'failed', now: MORNING + 121_000, durationMs: 1, usedTokens: 0, errorCode: 'provider_error' })

    expect(ended).toBe(false)
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([{ status: 'running', attempts: 2 }])
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs[0]).not.toHaveProperty('errorCode')
    expect(await ctx.flywheelStoreJobs.finish(current, { status: 'done', now: MORNING + 122_000, durationMs: 1, usedTokens: 0 })).toBe(true)
  })
})

describe('flywheelStoreJobs.defer', () => {
  test('puts the job back to run later, keeps the attempt and the tokens it used', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    const claim = await mustClaim(ctx)

    const deferred = await ctx.flywheelStoreJobs.defer(claim, { now: MORNING + 2000, runAfter: MORNING + 30_000, usedTokens: 4000, errorCode: 'rate_limited', countsAsAttempt: true })

    expect(deferred).toBe(true)
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([{ status: 'queued', attempts: 1, runAfter: MORNING + 30_000, usedTokens: 4000, errorCode: 'rate_limited' }])
    expect((await ctx.flywheelStoreAgents.list(MORNING + 2000))[0]?.usedTokensToday).toBe(4000)
    expect(await ctx.flywheelStoreJobs.claim(request({ now: MORNING + 29_999 }))).toBeUndefined()
    expect(await mustClaim(ctx, { now: MORNING + 30_000 })).toMatchObject({ fence: 2, job: { attempts: 2, usedTokens: 4000 } })
  })

  test('gives the attempt back when the attempt never started its work', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)

    await ctx.flywheelStoreJobs.defer(await mustClaim(ctx), { now: MORNING + 1, runAfter: MORNING + 15_000, usedTokens: 0, errorCode: 'turn_not_logged', countsAsAttempt: false })

    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([{ status: 'queued', attempts: 0 }])
    expect(await mustClaim(ctx, { now: MORNING + 15_000 })).toMatchObject({ fence: 2, job: { attempts: 1 } })
  })

  test('does not requeue the job when a later lease owns it', async () => {
    const ctx = await hostWithHelper()
    await ctx.flywheelStoreJobs.enqueue([evaluate(1)], MORNING)
    const stale = await mustClaim(ctx)
    await mustClaim(ctx, { now: MORNING + 120_000, workerId: 'w2' })

    const deferred = await ctx.flywheelStoreJobs.defer(stale, { now: MORNING + 121_000, runAfter: MORNING + DAY_MS, usedTokens: 0, countsAsAttempt: false })

    expect(deferred).toBe(false)
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([{ status: 'running', attempts: 2, runAfter: MORNING }])
  })
})

describe('flywheelStoreJobs.list and counts', () => {
  async function hostWithJobs(): Promise<Context> {
    const ctx = await hostWithHelper()
    await syncHelper(ctx, 'second')
    await ctx.flywheelStoreJobs.enqueue([evaluate(1), evaluate(2), evaluate(3), { kind: 'report', agentId: 'helper', day: '2026-03-09', revision: 1 }], MORNING)
    await ctx.flywheelStoreJobs.enqueue([evaluate(1, 'second')], MORNING + 1)
    await ctx.flywheelStoreJobs.finish(await mustClaim(ctx, { agentIds: ['helper'] }), { status: 'done', now: MORNING + 2, durationMs: 1, usedTokens: 0 })
    await ctx.flywheelStoreJobs.finish(await mustClaim(ctx, { agentIds: ['helper'] }), { status: 'failed', now: MORNING + 2, durationMs: 1, usedTokens: 0, errorCode: 'session_unreadable' })
    await mustClaim(ctx, { agentIds: ['helper'] })
    return ctx
  }

  test('lists jobs newest first, filtered by agent, kind, status, and error code, with the total of all that match', async () => {
    const ctx = await hostWithJobs()
    const jobs = ctx.flywheelStoreJobs

    expect((await jobs.list({ limit: 2 })).jobs.map(job => job.target)).toEqual([evaluate(1, 'second'), { kind: 'report', agentId: 'helper', day: '2026-03-09', revision: 1 }])
    expect((await jobs.list({ limit: 2, offset: 4 })).jobs.map(job => job.target)).toEqual([evaluate(1)])
    expect((await jobs.list({ limit: 2 })).total).toBe(5)
    expect((await jobs.list({ agentId: 'second', limit: 10 })).total).toBe(1)
    expect((await jobs.list({ kinds: ['report'], limit: 10 })).jobs.map(job => job.status)).toEqual(['done'])
    expect((await jobs.list({ statuses: ['queued', 'running'], limit: 10 })).jobs.map(job => job.target)).toEqual([evaluate(1, 'second'), evaluate(3), evaluate(2)])
    expect((await jobs.list({ errorCode: 'session_unreadable', limit: 10 })).jobs.map(job => job.target)).toEqual([evaluate(1)])
    expect(await jobs.list({ kinds: [], limit: 10 })).toEqual({ jobs: [], total: 0 })
  })

  test('lists only the jobs queued at or after a time when asked, and counts only those', async () => {
    const ctx = await hostWithHelper()
    const jobs = ctx.flywheelStoreJobs
    await jobs.enqueue([evaluate(1)], MORNING)
    await jobs.enqueue([evaluate(2)], MORNING + MINUTE_MS)
    await jobs.enqueue([evaluate(3)], MORNING + 2 * MINUTE_MS)

    const since = await jobs.list({ agentId: 'helper', kinds: ['evaluate'], statuses: ['queued', 'running'], createdSince: MORNING + MINUTE_MS, limit: 1 })
    const later = await jobs.list({ createdSince: MORNING + 2 * MINUTE_MS + 1, limit: 10 })

    expect({ targets: since.jobs.map(job => job.target), total: since.total }).toEqual({ targets: [evaluate(3)], total: 2 })
    expect(later).toEqual({ jobs: [], total: 0 })
  })

  test('counts jobs by kind and status, for one agent or all', async () => {
    const ctx = await hostWithJobs()
    const none = { queued: 0, running: 0, done: 0, failed: 0, cancelled: 0 }

    expect(await ctx.flywheelStoreJobs.counts()).toEqual({
      evaluate: { ...none, queued: 2, running: 1, failed: 1 },
      review: none,
      report: { ...none, done: 1 },
      draft: none,
    })
    expect(await ctx.flywheelStoreJobs.counts('second')).toEqual({ evaluate: { ...none, queued: 1 }, review: none, report: none, draft: none })
  })
})
