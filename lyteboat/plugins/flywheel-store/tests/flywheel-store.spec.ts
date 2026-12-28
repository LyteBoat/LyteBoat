/**
 * The `flywheelStore` service: whether a process can use the tables, how a
 * judged turn is stored and read back, what depends on a session's other
 * turns, and what a purge removes.
 */
import { existsSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import type { FlywheelJobClaim } from '@lyteboat/contracts/flywheel'
import { FLYWHEEL_TABLES_OWNER, flywheelMigrations } from '../src/flywheel-migrations.ts'
import { DAY_MS, HELPER_SKILLS, MINUTE_MS, MORNING, flywheelDatabaseFile, mountFlywheelStore, runOnFlywheelTables, sampleJudging, sampleRecord, scoredCapability, syncHelper } from './fixtures/flywheel-store-host.ts'

describe('flywheelStore.availability', () => {
  test('a process that migrates creates the tables and reports their last migration and the time zone their days are cut in', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())

    expect(ctx.flywheelStore.availability()).toEqual({ available: true, schemaVersion: '0008', timeZone: 'Asia/Shanghai' })
  })

  test('a process that does not migrate reports missing, creates nothing, and refuses every query when there is no database', async () => {
    const file = flywheelDatabaseFile()
    const ctx = await mountFlywheelStore(file, { migrate: false })

    expect(ctx.flywheelStore.availability()).toMatchObject({ available: false, reason: 'missing' })
    expect(existsSync(file)).toBe(false)
    await expect(ctx.flywheelStore.readEvaluation({ agentId: 'helper', sessionId: 's1', turn: 1 })).rejects.toThrow('are not available')
  })

  test('a process that does not migrate finds the tables without a restart once a scoring process created them', async () => {
    const file = flywheelDatabaseFile()
    const studio = await mountFlywheelStore(file, { migrate: false, probeIntervalMs: 100 })

    await mountFlywheelStore(file)

    await expect.poll(() => studio.flywheelStore.availability(), { timeout: 5000 }).toEqual({ available: true, schemaVersion: '0008', timeZone: 'Asia/Shanghai' })
    expect(await studio.flywheelStoreAgents.list()).toEqual([])
  })

  test('a process that mounted without migrating creates the tables once it is told to migrate', async () => {
    const file = flywheelDatabaseFile()
    const ctx = await mountFlywheelStore(file, { timeZone: 'Asia/Kolkata' })
    const mounted = ctx.flywheelStore.availability()

    const migrated = await ctx.flywheelStore.migrate()

    expect(mounted).toMatchObject({ available: false, reason: 'missing' })
    expect(migrated).toEqual({ available: true, schemaVersion: '0008', timeZone: 'Asia/Kolkata' })
    expect(ctx.flywheelStore.availability()).toEqual(migrated)
    expect((await ctx.flywheelStoreAgents.sync({ agentId: 'helper', skills: HELPER_SKILLS, now: MORNING })).timeZone).toBe('Asia/Kolkata')
  })

  test('a process told to migrate is refused, with what to set, when the database records another time zone', async () => {
    const file = flywheelDatabaseFile()
    await syncHelper(await mountFlywheelStore(file))
    const berlin = await mountFlywheelStore(file, { timeZone: 'Europe/Berlin' })

    await expect(berlin.flywheelStore.migrate()).rejects.toThrow('the database cuts days in Asia/Shanghai, and this process is configured for Europe/Berlin; set the flywheel store\'s `timeZone` to Asia/Shanghai')
  })

  test('a process configured for another time zone than the database records cannot use the tables', async () => {
    const file = flywheelDatabaseFile()
    await syncHelper(await mountFlywheelStore(file))

    const studio = await mountFlywheelStore(file, { migrate: false, timeZone: 'Europe/Berlin' })

    expect(studio.flywheelStore.availability()).toMatchObject({ available: false, reason: 'time_zone', message: expect.stringContaining('Asia/Shanghai') })
  })
  test('a process that migrates does not start when the database records another time zone, nor with a time zone that does not exist', async () => {
    const file = flywheelDatabaseFile()
    await syncHelper(await mountFlywheelStore(file))

    await expect(mountFlywheelStore(file, { migrate: true, timeZone: 'Europe/Berlin' })).rejects.toThrow('the database cuts days in Asia/Shanghai, and this process is configured for Europe/Berlin')
    await expect(mountFlywheelStore(file, { migrate: true, timeZone: 'Mars/Olympus' })).rejects.toThrow('"Mars/Olympus" is not an IANA time zone')
  })

  test('tables a later build migrated are reported newer, and a process that migrates does not start on them', async () => {
    const file = flywheelDatabaseFile()
    const later = await mountFlywheelStore(file)
    await later.datasourceSql.open({ name: FLYWHEEL_TABLES_OWNER, migrations: { ...flywheelMigrations, '0099': { up: async () => {} } }, mode: 'migrate' })

    const studio = await mountFlywheelStore(file, { migrate: false })

    expect(studio.flywheelStore.availability()).toMatchObject({ available: false, reason: 'newer', message: expect.stringContaining('0099') })
    await expect(mountFlywheelStore(file)).rejects.toThrow('have migration 0099, which this build does not have (its last is 0008)')
  })

  test('tables an earlier build migrated are reported older until a process that migrates brings them up', async () => {
    const file = flywheelDatabaseFile()
    const studio = await mountFlywheelStore(file, { migrate: false, probeIntervalMs: 100 })
    const earliest = Object.fromEntries(Object.entries(flywheelMigrations).slice(0, 1))
    await studio.datasourceSql.open({ name: FLYWHEEL_TABLES_OWNER, migrations: earliest, mode: 'migrate' })
    await expect.poll(() => studio.flywheelStore.availability(), { timeout: 5000 }).toMatchObject({ available: false, reason: 'older' })

    await mountFlywheelStore(file)

    await expect.poll(() => studio.flywheelStore.availability(), { timeout: 5000 }).toEqual({ available: true, schemaVersion: '0008', timeZone: 'Asia/Shanghai' })
  })
})

describe('flywheelStore.recordEvaluation', () => {
  test('stores the turn\'s facts, its scores, and its long text, and reads them back', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    const record = sampleRecord(1, { capabilities: [scoredCapability('Order lookup')], handoff: 'billing', attributions: [{ category: 'tool_error', explanation: 'x' }, { category: 'tool_error', explanation: 'y' }] }, { traceId: 't-1' })

    const written = await ctx.flywheelStore.recordEvaluation(record, { now: MORNING + 5 * MINUTE_MS })

    expect(written).toBe(true)
    expect(await ctx.flywheelStore.readEvaluation(record)).toEqual({
      agentId: 'helper', sessionId: 's1', turn: 1,
      evaluationId: expect.stringMatching(/^[0-9a-f]{32}$/u),
      userId: 'u1', day: '2026-03-10', askedAt: MORNING + MINUTE_MS, traceId: 't-1',
      outcome: 'completed', firstTurn: true,
      capabilityId: 'skill-orders',
      dimensionScores: { task_resolution: 5, groundedness: 4, skill_match: 5 },
      score: 4.6, verdict: 'good', boundary: 'in_scope', verification: 'light_only',
      attributions: ['tool_error'],
      contextLost: false, handoff: 'billing',
      stamp: { model: 'mock/judge', rubricVersion: '1', promptVersion: '1' },
      revision: 1, evaluatedAt: MORNING + 5 * MINUTE_MS,
      evidence: { questionExcerpt: 'question 1', evaluation: record.judging.evaluation, rawOutputs: record.judging.rawOutputs, cuts: record.judging.cuts },
    })
  })

  test('cuts the day in the configured time zone, not in UTC', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    const lateEvening = Date.UTC(2026, 2, 10, 16, 30, 0)

    await ctx.flywheelStore.recordEvaluation(sampleRecord(1, {}, { askedAt: lateEvening - 31 * MINUTE_MS }), { now: lateEvening })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(2, {}, { askedAt: lateEvening }), { now: lateEvening })

    const { evaluations } = await ctx.flywheelStore.listEvaluations({ agentId: 'helper', limit: 10 })
    expect(evaluations.map(evaluation => [evaluation.turn, evaluation.day])).toEqual([[2, '2026-03-11'], [1, '2026-03-10']])
  })

  test('a second judging of the turn replaces the first under the same id with the next revision', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1), { now: MORNING })
    const first = await ctx.flywheelStore.readEvaluation(sampleRecord(1))

    await ctx.flywheelStore.recordEvaluation(sampleRecord(1, { verdict: 'bad', score: 1, dimensionScores: { task_resolution: 1 } }), { now: MORNING + MINUTE_MS })

    const second = await ctx.flywheelStore.readEvaluation(sampleRecord(1))
    expect(second).toMatchObject({ evaluationId: first?.evaluationId, revision: 2, verdict: 'bad', score: 1, dimensionScores: { task_resolution: 1 }, evaluatedAt: MORNING + MINUTE_MS })
    expect(second?.dimensionScores).toEqual({ task_resolution: 1 })
    expect((await ctx.flywheelStore.listEvaluations({ agentId: 'helper', limit: 10 })).total).toBe(1)
  })

  test('takes the first capability as the primary one and leaves a name the agent does not have unresolved', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)

    await ctx.flywheelStore.recordEvaluation(sampleRecord(1, { capabilities: [scoredCapability('Refunds'), scoredCapability('Order lookup')] }), { now: MORNING })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(2, { capabilities: [scoredCapability('Weather')] }), { now: MORNING })

    expect((await ctx.flywheelStore.readEvaluation(sampleRecord(1)))?.capabilityId).toBe('skill-refunds')
    expect(await ctx.flywheelStore.readEvaluation(sampleRecord(2))).not.toHaveProperty('capabilityId')
  })

  test('counts a new demand under one candidate capability per label, however the label is spaced', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)

    await ctx.flywheelStore.recordEvaluation(sampleRecord(1, { newDemand: { label: 'Change  address', goal: 'Change where an order ships.' } }), { now: MORNING })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(2, { newDemand: { label: ' Change address ', goal: 'Another wording.' } }), { now: MORNING })

    const first = await ctx.flywheelStore.readEvaluation(sampleRecord(1))
    const second = await ctx.flywheelStore.readEvaluation(sampleRecord(2))
    expect(first?.newDemandCapabilityId).toMatch(/^candidate-/u)
    expect(second?.newDemandCapabilityId).toBe(first?.newDemandCapabilityId)
    expect((await ctx.flywheelStoreAgents.capabilities('helper')).filter(capability => capability.kind === 'candidate')).toEqual([
      { agentId: 'helper', capabilityId: first?.newDemandCapabilityId, kind: 'candidate', name: 'Change address', description: 'Change where an order ships.', enabled: true },
    ])
  })

  test('counts a candidate that was merged as the capability it was merged into', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1, { newDemand: { label: 'Money back', goal: 'Get money back.' } }), { now: MORNING })
    await runOnFlywheelTables(ctx, `update flywheel_capabilities set merged_into = 'skill-refunds' where kind = 'candidate'`)

    await ctx.flywheelStore.recordEvaluation(sampleRecord(2, { newDemand: { label: 'Money back', goal: 'Get money back.' }, capabilities: [scoredCapability('Money back')] }), { now: MORNING })

    expect(await ctx.flywheelStore.readEvaluation(sampleRecord(2))).toMatchObject({ newDemandCapabilityId: 'skill-refunds', capabilityId: 'skill-refunds' })
  })
})

describe('flywheelStore.recordEvaluation across a session', () => {
  const orders = { capabilities: [scoredCapability('Order lookup')] }
  const refunds = { capabilities: [scoredCapability('Refunds')] }
  const asking = { clarification: { capability: 'Refunds', gap: 'which order' } }

  test('turns judged out of order end with the prior capability and the clarification outcome of turns judged in order', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    const records = [
      sampleRecord(1, orders),
      sampleRecord(2, { score: 0, verdict: 'bad', dimensionScores: {} }, { outcome: 'errored' }),
      sampleRecord(3, { ...refunds, ...asking }),
      sampleRecord(4, refunds),
      sampleRecord(5, orders),
    ]

    for (const index of [3, 0, 4, 2, 1]) {
      const record = records[index]
      if (record !== undefined) await ctx.flywheelStore.recordEvaluation(record, { now: MORNING + 10 * MINUTE_MS })
    }

    const { evaluations } = await ctx.flywheelStore.listEvaluations({ agentId: 'helper', sessionId: 's1', limit: 10 })
    expect(evaluations.toReversed().map(evaluation => [evaluation.turn, evaluation.capabilityId, evaluation.priorCapabilityId, evaluation.clarification])).toEqual([
      [1, 'skill-orders', undefined, undefined],
      [2, undefined, 'skill-orders', undefined],
      [3, 'skill-refunds', 'skill-orders', { capabilityId: 'skill-refunds', resolved: true }],
      [4, 'skill-refunds', 'skill-refunds', undefined],
      [5, 'skill-orders', 'skill-refunds', undefined],
    ])
  })

  test('a clarification stays undecided until a later turn of the session is judged', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)

    await ctx.flywheelStore.recordEvaluation(sampleRecord(1, asking), { now: MORNING })

    expect((await ctx.flywheelStore.readEvaluation(sampleRecord(1)))?.clarification).toEqual({ capabilityId: 'skill-refunds' })
  })

  test.each([
    ['asked for clarification again', sampleRecord(2, asking)],
    ['lost the conversation\'s context', sampleRecord(2, { contextLoss: 'forgot the order number' })],
    ['did not end normally', sampleRecord(2, {}, { outcome: 'errored' })],
    ['was turned away', sampleRecord(2, {}, { outcome: 'rejected' })],
  ])('a clarification is not resolved when the next judged turn %s', async (_how, next) => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)

    await ctx.flywheelStore.recordEvaluation(next, { now: MORNING })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1, asking), { now: MORNING })

    expect((await ctx.flywheelStore.readEvaluation(sampleRecord(1)))?.clarification).toEqual({ capabilityId: 'skill-refunds', resolved: false })
  })

  test('a clarification is resolved by a turn that stopped at a tool, and a re-judging of that turn decides again', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1, asking), { now: MORNING })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(2, {}, { outcome: 'tool_stopped' }), { now: MORNING })
    const resolvedFirst = (await ctx.flywheelStore.readEvaluation(sampleRecord(1)))?.clarification

    await ctx.flywheelStore.recordEvaluation(sampleRecord(2, { contextLoss: 'forgot' }, { outcome: 'tool_stopped' }), { now: MORNING })

    expect(resolvedFirst).toEqual({ capabilityId: 'skill-refunds', resolved: true })
    expect((await ctx.flywheelStore.readEvaluation(sampleRecord(1)))?.clarification).toEqual({ capabilityId: 'skill-refunds', resolved: false })
  })

  test('another session\'s turns do not count as neighbours', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1, orders, { sessionId: 's0' }), { now: MORNING })

    await ctx.flywheelStore.recordEvaluation(sampleRecord(2, refunds), { now: MORNING })

    expect(await ctx.flywheelStore.readEvaluation(sampleRecord(2))).not.toHaveProperty('priorCapabilityId')
  })
})

describe('flywheelStore.recordEvaluation under a lease', () => {
  const claimRequest = { workerId: 'w1', now: MORNING, leaseMs: 120_000, reserveTokens: 20_000, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000 }

  test('ends the job done and settles the tokens the judging used in place of the reservation', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'helper', sessionId: 's1', turn: 1 }], MORNING)
    const claim = await ctx.flywheelStoreJobs.claim(claimRequest)
    if (claim === undefined) throw new Error('nothing was claimed')
    const reserved = (await ctx.flywheelStoreAgents.list(MORNING))[0]?.usedTokensToday

    const written = await ctx.flywheelStore.recordEvaluation({ ...sampleRecord(1), judging: sampleJudging({}, 7300) }, { claim, now: MORNING + 4000, durationMs: 4000 })

    expect(reserved).toBe(20_000)
    expect(written).toBe(true)
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([{ status: 'done', usedTokens: 7300, durationMs: 4000, endedAt: MORNING + 4000, attempts: 1 }])
    expect((await ctx.flywheelStoreAgents.list(MORNING + 4000))[0]?.usedTokensToday).toBe(7300)
  })

  test('writes no evaluation and leaves the job to its new lease when the claim\'s fence is stale, and still counts the tokens', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'helper', sessionId: 's1', turn: 1 }], MORNING)
    const stale = await ctx.flywheelStoreJobs.claim(claimRequest)
    const current = await ctx.flywheelStoreJobs.claim({ ...claimRequest, workerId: 'w2', now: MORNING + 130_000 })
    if (stale === undefined || current === undefined) throw new Error('nothing was claimed')

    const written = await ctx.flywheelStore.recordEvaluation({ ...sampleRecord(1), judging: sampleJudging({}, 7300) }, { claim: stale, now: MORNING + 131_000 })

    expect(written).toBe(false)
    expect(await ctx.flywheelStore.readEvaluation(sampleRecord(1))).toBeUndefined()
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([{ status: 'running', attempts: 2, usedTokens: 7300 }])
    expect((await ctx.flywheelStoreAgents.list(MORNING + 131_000))[0]?.usedTokensToday).toBe(20_000 + 7300)
    expect(await ctx.flywheelStore.recordEvaluation(sampleRecord(1), { claim: current, now: MORNING + 132_000 })).toBe(true)
  })
})

describe('flywheelStore.recordEvaluation and the columns\' declared lengths', () => {
  test('refuses a trace id of 256 characters, naming the column and its length, and stores nothing', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    const record = sampleRecord(1, {}, { traceId: 't'.repeat(256) })

    const refused = ctx.flywheelStore.recordEvaluation(record, { now: MORNING })

    await expect(refused).rejects.toThrow('flywheel_turn_evaluations.trace_id holds at most 255 characters, and the value to store has 256')
    expect(await ctx.flywheelStore.readEvaluation(record)).toBeUndefined()
  })

  test('refuses a handoff key longer than its column, and leaves the job of the lease running', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'helper', sessionId: 's1', turn: 1 }], MORNING)
    const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now: MORNING, leaseMs: 120_000, reserveTokens: 20_000, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000 })
    if (claim === undefined) throw new Error('nothing was claimed')

    const refused = ctx.flywheelStore.recordEvaluation(sampleRecord(1, { handoff: 'h'.repeat(256) }), { claim, now: MORNING + 1000 })

    await expect(refused).rejects.toThrow('flywheel_turn_evaluations.handoff holds at most 255 characters')
    expect((await ctx.flywheelStoreJobs.list({ limit: 10 })).jobs).toMatchObject([{ status: 'running', attempts: 1 }])
  })

  test('stores a trace id of exactly 255 characters, and counts a user id in characters, not in UTF-16 units', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    const record = sampleRecord(1, {}, { traceId: 't'.repeat(255), userId: '\u{1F600}'.repeat(255) })

    const written = await ctx.flywheelStore.recordEvaluation(record, { now: MORNING })

    expect(written).toBe(true)
    expect(await ctx.flywheelStore.readEvaluation(record)).toMatchObject({ traceId: record.traceId, userId: record.userId })
  })
})

describe('flywheelStore.listEvaluations', () => {
  test('filters by time, session, verdict, and capability, newest question first, and pages with the total', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStoreAgents.sync({ agentId: 'other', skills: HELPER_SKILLS, now: MORNING })
    const store = ctx.flywheelStore
    await store.recordEvaluation(sampleRecord(1, { capabilities: [scoredCapability('Order lookup')] }), { now: MORNING })
    await store.recordEvaluation(sampleRecord(2, { verdict: 'bad' }), { now: MORNING })
    await store.recordEvaluation(sampleRecord(3, { verdict: 'fair' }, { sessionId: 's2' }), { now: MORNING })
    await store.recordEvaluation(sampleRecord(4, {}, { agentId: 'other' }), { now: MORNING })
    const turnsOf = async (query: Partial<Parameters<typeof store.listEvaluations>[0]>) => {
      const { evaluations, total } = await store.listEvaluations({ agentId: 'helper', limit: 10, ...query })
      return { turns: evaluations.map(evaluation => evaluation.turn), total }
    }

    expect(await turnsOf({})).toEqual({ turns: [3, 2, 1], total: 3 })
    expect(await turnsOf({ since: MORNING + 2 * MINUTE_MS, until: MORNING + 3 * MINUTE_MS })).toEqual({ turns: [2], total: 1 })
    expect(await turnsOf({ sessionId: 's2' })).toEqual({ turns: [3], total: 1 })
    expect(await turnsOf({ verdicts: ['bad', 'fair'] })).toEqual({ turns: [3, 2], total: 2 })
    expect(await turnsOf({ verdicts: [] })).toEqual({ turns: [], total: 0 })
    expect(await turnsOf({ capabilityId: 'skill-orders' })).toEqual({ turns: [1], total: 1 })
    expect(await turnsOf({ limit: 1, offset: 1 })).toEqual({ turns: [2], total: 3 })
  })

  test('reads the long text only when asked', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1), { now: MORNING })

    const plain = await ctx.flywheelStore.listEvaluations({ agentId: 'helper', limit: 10 })
    const withEvidence = await ctx.flywheelStore.listEvaluations({ agentId: 'helper', limit: 10, withEvidence: true })

    expect(plain.evaluations[0]).not.toHaveProperty('evidence')
    expect(withEvidence.evaluations[0]?.evidence?.questionExcerpt).toBe('question 1')
  })
})

describe('flywheelStore.purgeExpired', () => {
  test('removes the long text of evaluations and the ended jobs older than the retention, and keeps the evaluation rows', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    const jobs = ctx.flywheelStoreJobs
    const claimRequest = { workerId: 'w1', leaseMs: 120_000, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000 }
    await jobs.enqueue([1, 2, 3].map(turn => ({ kind: 'evaluate' as const, agentId: 'helper', sessionId: 's1', turn })), MORNING)
    const old = await jobs.claim({ ...claimRequest, now: MORNING })
    if (old === undefined) throw new Error('nothing was claimed')
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1), { claim: old, now: MORNING })
    const recent = await jobs.claim({ ...claimRequest, now: MORNING + 89 * DAY_MS })
    if (recent === undefined) throw new Error('nothing was claimed')
    await ctx.flywheelStore.recordEvaluation(sampleRecord(2), { claim: recent, now: MORNING + 89 * DAY_MS })

    const purged = await ctx.flywheelStore.purgeExpired(MORNING + 90 * DAY_MS + 1, 90)

    expect(purged).toEqual({ evidence: 1, jobs: 1, reports: 0, issues: 0 })
    expect(await ctx.flywheelStore.readEvaluation(sampleRecord(1))).toMatchObject({ verdict: 'good', revision: 1 })
    expect(await ctx.flywheelStore.readEvaluation(sampleRecord(1))).not.toHaveProperty('evidence')
    expect(await ctx.flywheelStore.readEvaluation(sampleRecord(2))).toHaveProperty('evidence')
    expect((await jobs.list({ limit: 10 })).jobs.map(job => [job.status, job.target.kind === 'evaluate' ? job.target.turn : undefined])).toEqual([['queued', 3], ['done', 2]])
  })

  test('clears a report by the day it is about, however lately it was written, and a failed attempt\'s reason with it', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    const reports = ctx.flywheelStoreReports
    const writtenLate = MORNING + 89 * DAY_MS
    const attemptOf = async (day: string): Promise<FlywheelJobClaim> => {
      await reports.begin({ agentId: 'helper', day, expectedRevision: 0, now: writtenLate })
      const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now: writtenLate, leaseMs: 120_000, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['report'] })
      if (claim === undefined) throw new Error('nothing was claimed')
      return claim
    }
    const coverage = { requestCount: 1, evaluatedTurns: 1, scoredTurns: 1, unfinishedTurns: 0 }
    await reports.finish(await attemptOf('2026-03-09'), { status: 'completed', now: writtenLate, durationMs: 1, usedTokens: 0, markdown: 'Orders went well.', references: [], coverage, stamp: { model: 'mock/judge', promptVersion: '1' } })
    await reports.finish(await attemptOf('2026-03-10'), { status: 'failed', now: writtenLate, durationMs: 1, usedTokens: 0, error: 'the provider said: quota', errorCode: 'provider_error' })
    const HOUR_MS = 60 * MINUTE_MS

    // In Asia/Shanghai, 2026-03-09 ends 9 hours before MORNING and 2026-03-10 ends 15 hours after it.
    const bothKept = await ctx.flywheelStore.purgeExpired(MORNING + 90 * DAY_MS - 10 * HOUR_MS, 90)
    const firstDayOutlived = await ctx.flywheelStore.purgeExpired(MORNING + 90 * DAY_MS - 9 * HOUR_MS, 90)
    const failedBefore = (await reports.read('helper', '2026-03-10')).attempt
    const secondDayOutlived = await ctx.flywheelStore.purgeExpired(MORNING + 90 * DAY_MS + 15 * HOUR_MS, 90)

    expect([bothKept.reports, firstDayOutlived.reports, secondDayOutlived.reports]).toEqual([0, 1, 1])
    expect((await reports.read('helper', '2026-03-09')).report).toEqual({ agentId: 'helper', day: '2026-03-09', revision: 1, status: 'completed', references: [], coverage, stamp: { model: 'mock/judge', promptVersion: '1' }, createdAt: writtenLate, generatedAt: writtenLate })
    expect(failedBefore).toMatchObject({ status: 'failed', error: 'the provider said: quota' })
    expect((await reports.read('helper', '2026-03-10')).attempt).toEqual({ agentId: 'helper', day: '2026-03-10', revision: 1, status: 'failed', errorCode: 'provider_error', references: [], createdAt: writtenLate, generatedAt: writtenLate })
  })

  test('removes nothing when nothing outlived the retention', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1), { now: MORNING })

    expect(await ctx.flywheelStore.purgeExpired(MORNING + 90 * DAY_MS, 90)).toEqual({ evidence: 0, jobs: 0, reports: 0, issues: 0 })
  })
})
