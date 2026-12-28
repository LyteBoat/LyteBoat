/**
 * The job queue's part in deep reviews and eval case drafts: what makes a
 * `draft` job unique, and whose `review` and `draft` jobs a claim takes.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelJobKind, FlywheelJobTarget } from '@lyteboat/contracts/flywheel'
import type { FlywheelJobClaimRequest } from '@lyteboat/flywheel-store/jobs'
import { MORNING, flywheelDatabaseFile, mountFlywheelStore, syncHelper } from './fixtures/flywheel-store-host.ts'

const TURN = { agentId: 'helper', sessionId: 's1', turn: 1 }
const TARGETS = {
  evaluate: { kind: 'evaluate', ...TURN },
  report: { kind: 'report', agentId: 'helper', day: '2026-03-09', revision: 1 },
  review: { kind: 'review', ...TURN, reviewId: 'r1' },
  draft: { kind: 'draft', ...TURN, reviewId: 'r1', batch: 'b1' },
} satisfies Record<FlywheelJobKind, FlywheelJobTarget>

const request = (overrides: Partial<FlywheelJobClaimRequest> = {}): FlywheelJobClaimRequest =>
  ({ workerId: 'w1', now: MORNING, leaseMs: 120_000, reserveTokens: 20_000, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, ...overrides })

async function hostWithEveryKindQueued(): Promise<Context> {
  const ctx = await mountFlywheelStore(flywheelDatabaseFile())
  await syncHelper(ctx)
  await ctx.flywheelStoreJobs.enqueue(Object.values(TARGETS), MORNING)
  return ctx
}

async function claimedKinds(ctx: Context, overrides: Partial<FlywheelJobClaimRequest> = {}): Promise<string[]> {
  const kinds: string[] = []
  for (;;) {
    const claim = await ctx.flywheelStoreJobs.claim(request(overrides))
    if (claim === undefined) return kinds.sort()
    kinds.push(claim.job.target.kind)
  }
}

describe('flywheelStoreJobs.enqueue', () => {
  test('tells an issue\'s draft jobs apart by their batch, and reads a draft target back', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    const targets: FlywheelJobTarget[] = [TARGETS.draft, { ...TARGETS.draft, batch: 'b2' }, { ...TARGETS.draft, reviewId: 'r2' }]

    const queued = await ctx.flywheelStoreJobs.enqueue(targets, MORNING)
    const again = await ctx.flywheelStoreJobs.enqueue(targets, MORNING + 1)

    expect([queued, again]).toEqual([3, 0])
    expect((await ctx.flywheelStoreJobs.list({ kinds: ['draft'], limit: 10 })).jobs.map(job => job.target).toReversed()).toEqual(targets)
    expect((await ctx.flywheelStoreJobs.counts('helper')).draft).toEqual({ queued: 3, running: 0, done: 0, failed: 0, cancelled: 0 })
  })
})

describe('flywheelStoreJobs.claim', () => {
  test('takes what a person asked for before a report, and a report before a scoring job', async () => {
    const ctx = await hostWithEveryKindQueued()

    const order: string[] = []
    for (let taken = 0; taken < 4; taken++) order.push((await ctx.flywheelStoreJobs.claim(request()))?.job.target.kind ?? 'none')

    expect(order.slice(0, 2).sort()).toEqual(['draft', 'review'])
    expect(order.slice(2)).toEqual(['report', 'evaluate'])
  })

  test('leases a paused agent\'s review and draft jobs, and neither its scoring job nor its report', async () => {
    const ctx = await hostWithEveryKindQueued()
    await ctx.flywheelStoreAgents.update('helper', { paused: true })

    expect(await claimedKinds(ctx)).toEqual(['draft', 'review'])
    expect(await claimedKinds(ctx, { kinds: ['evaluate', 'report'] })).toEqual([])
  })

  test('leases a paused agent\'s review job to a claim that names the kind, and nothing to one that names another', async () => {
    const ctx = await hostWithEveryKindQueued()
    await ctx.flywheelStoreAgents.update('helper', { paused: true })

    expect(await claimedKinds(ctx, { kinds: ['evaluate'] })).toEqual([])
    expect(await claimedKinds(ctx, { kinds: ['review'] })).toEqual(['review'])
  })

  test('leases no job of a disabled agent, whatever its kind', async () => {
    const ctx = await hostWithEveryKindQueued()
    await ctx.flywheelStoreAgents.update('helper', { enabled: false })

    expect(await claimedKinds(ctx)).toEqual([])
  })

  test('leases a paused agent\'s review job only within the agent\'s budget', async () => {
    const ctx = await hostWithEveryKindQueued()
    await ctx.flywheelStoreAgents.update('helper', { paused: true })

    expect(await claimedKinds(ctx, { dailyTokenLimit: 10_000 })).toEqual([])
  })
})
