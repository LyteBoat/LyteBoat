/**
 * `flywheelStoreJobs.list` for one day's jobs: the jobs queued inside a
 * stretch of time, each with the head of its turn's question where the turn
 * has an evaluation whose long text is kept.
 */
import { describe, expect, test } from 'vitest'
import { DAY_MS, MINUTE_MS, MORNING, flywheelDatabaseFile, mountFlywheelStore, sampleRecord, syncHelper } from './fixtures/flywheel-store-host.ts'

describe('flywheelStoreJobs.list with questions', () => {
  test('reads the question of each job whose turn has an evaluation, and none for a report job or an unjudged turn', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1), { now: MORNING })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(2), { now: MORNING })
    await ctx.flywheelStoreJobs.enqueue([
      { kind: 'evaluate', agentId: 'helper', sessionId: 's1', turn: 1, batch: 'again' },
      { kind: 'review', agentId: 'helper', sessionId: 's1', turn: 2, reviewId: 'r1' },
      { kind: 'evaluate', agentId: 'helper', sessionId: 's1', turn: 3 },
      { kind: 'report', agentId: 'helper', day: '2026-03-09', revision: 1 },
    ], MORNING)

    const withQuestions = await ctx.flywheelStoreJobs.list({ agentId: 'helper', limit: 10, withQuestions: true })
    const without = await ctx.flywheelStoreJobs.list({ agentId: 'helper', limit: 10 })

    expect(withQuestions.jobs.map(job => [job.target.kind, job.question])).toEqual([['report', undefined], ['evaluate', undefined], ['review', 'question 2'], ['evaluate', 'question 1']])
    expect(without.jobs.every(job => job.question === undefined)).toBe(true)
    expect(withQuestions.total).toBe(4)
  })

  test('reads no question once the evaluation\'s long text is purged, and none for an empty list', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1), { now: MORNING })
    await ctx.flywheelStore.purgeExpired(MORNING + 91 * DAY_MS, 90)
    const empty = await ctx.flywheelStoreJobs.list({ agentId: 'helper', limit: 10, withQuestions: true })
    await ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'helper', sessionId: 's1', turn: 1, batch: 'again' }], MORNING + 91 * DAY_MS)

    const afterPurge = await ctx.flywheelStoreJobs.list({ agentId: 'helper', limit: 10, withQuestions: true })

    expect(empty).toEqual({ jobs: [], total: 0 })
    expect(afterPurge.jobs).toHaveLength(1)
    expect(afterPurge.jobs[0]).not.toHaveProperty('question')
  })

  test('lists the jobs queued from a time up to, not including, another', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    const queueAt = (turn: number, now: number) => ctx.flywheelStoreJobs.enqueue([{ kind: 'evaluate', agentId: 'helper', sessionId: 's1', turn }], now)
    await queueAt(1, MORNING - 1)
    await queueAt(2, MORNING)
    await queueAt(3, MORNING + MINUTE_MS - 1)
    await queueAt(4, MORNING + MINUTE_MS)

    const { jobs, total } = await ctx.flywheelStoreJobs.list({ agentId: 'helper', createdSince: MORNING, createdBefore: MORNING + MINUTE_MS, limit: 10 })

    expect(jobs.map(job => (job.target.kind === 'evaluate' ? job.target.turn : undefined))).toEqual([3, 2])
    expect(total).toBe(2)
  })
})
