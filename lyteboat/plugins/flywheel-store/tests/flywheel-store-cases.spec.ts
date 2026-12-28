/**
 * What the store keeps of an issue's eval case: asking for the model's
 * draft, writing the draft a `draft` job made under its lease, what a job
 * that ended without one leaves, and the link to the case once it is written.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelCaseDrafting, FlywheelIssue, FlywheelJobClaim } from '@lyteboat/contracts/flywheel'
import { DAY_MS, MINUTE_MS, MORNING, claimReviewJob, flywheelDatabaseFile, mountFlywheelStore, sampleReviewCreation, sampleReviewJudging, syncHelper } from './fixtures/flywheel-store-host.ts'

const LATER = MORNING + 5 * MINUTE_MS

const DRAFTING: FlywheelCaseDrafting = {
  draft: { contextKeys: ['account'], turns: [{ message: 'question 1' }], expect: { skill: 'orders', tools: { called: ['lookup'] } }, writtenByModel: true },
  modelCalls: 1,
  usedTokens: 900,
}

/** A host with agent `helper` and one review of turns 1 to 3: turns 1 and 2 judged `bad` and confirmed, turn 3 judged and left open. */
async function hostWithConfirmedIssues(): Promise<{ ctx: Context; first: FlywheelIssue; second: FlywheelIssue; open: FlywheelIssue }> {
  const ctx = await mountFlywheelStore(flywheelDatabaseFile())
  await syncHelper(ctx)
  const { turns } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2, 3]), MORNING)
  for (let judged = 0; judged < 3; judged += 1) await ctx.flywheelStoreReviews.recordTurn(await claimReviewJob(ctx), { kind: 'judged', judging: sampleReviewJudging() }, MORNING + MINUTE_MS)
  const [first, second, open] = turns
  if (first === undefined || second === undefined || open === undefined) throw new Error('the review has no three turns')
  for (const issue of [first, second]) await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: issue.id, state: 'confirmed', actor: 'ann' }, MORNING + 2 * MINUTE_MS)
  return { ctx, first, second, open }
}

async function claimDraftJob(ctx: Context, now = LATER): Promise<FlywheelJobClaim> {
  const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now, leaseMs: 120_000, reserveTokens: 12_000, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['draft'] })
  if (claim === undefined) throw new Error('no draft job was claimed')
  return claim
}

const draftOf = async (ctx: Context, issue: FlywheelIssue): Promise<FlywheelIssue['caseDraft']> => (await ctx.flywheelStoreIssues.read('helper', issue.id))?.caseDraft

const draftJobsOf = async (ctx: Context): Promise<Record<string, number>> => (await ctx.flywheelStoreJobs.counts('helper')).draft

describe('flywheelStoreCases.requestDrafts', () => {
  test('queues one draft job per confirmed issue and marks its draft queued when drafts are asked for', async () => {
    const { ctx, first, second } = await hostWithConfirmedIssues()

    const queued = await ctx.flywheelStoreCases.requestDrafts('helper', [first.id, second.id], 'b1', LATER)

    expect(queued).toBe(2)
    expect([await draftOf(ctx, first), await draftOf(ctx, second)]).toEqual([{ status: 'queued' }, { status: 'queued' }])
    const { jobs } = await ctx.flywheelStoreJobs.list({ kinds: ['draft'], limit: 10 })
    expect(jobs.map(job => job.target).toReversed()).toEqual([
      { kind: 'draft', agentId: 'helper', sessionId: 's1', turn: 1, reviewId: first.reviewId, batch: 'b1' },
      { kind: 'draft', agentId: 'helper', sessionId: 's1', turn: 2, reviewId: first.reviewId, batch: 'b1' },
    ])
  })

  test('queues nothing more when the same batch, or another one, asks for a draft that is still queued', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER)

    const sameBatch = await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER + 1)
    const otherBatch = await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b2', LATER + 2)

    expect([sameBatch, otherBatch]).toEqual([0, 0])
    expect(await draftJobsOf(ctx)).toMatchObject({ queued: 1 })
  })

  test('queues a draft again under a new batch, and not under the old one, when the earlier draft was written', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER)
    await ctx.flywheelStoreCases.recordDraft(await claimDraftJob(ctx), DRAFTING, LATER + MINUTE_MS)

    const oldBatch = await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER + 2 * MINUTE_MS)
    const afterOldBatch = await draftOf(ctx, first)
    const newBatch = await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b2', LATER + 2 * MINUTE_MS)

    expect([oldBatch, newBatch]).toEqual([0, 1])
    expect(afterOldBatch).toEqual({ status: 'ready', draft: DRAFTING.draft })
    expect(await draftOf(ctx, first)).toEqual({ status: 'queued' })
  })

  test('leaves out an open issue, an issue with a case, an issue of another agent, and an unknown one', async () => {
    const { ctx, first, second, open } = await hostWithConfirmedIssues()
    await syncHelper(ctx, 'other')
    await ctx.flywheelStoreCases.link('helper', second.id, 'flywheel-case-2', LATER)

    const queued = await ctx.flywheelStoreCases.requestDrafts('helper', [open.id, second.id, 'no-such-issue'], 'b1', LATER)
    const otherAgent = await ctx.flywheelStoreCases.requestDrafts('other', [first.id], 'b1', LATER)
    const none = await ctx.flywheelStoreCases.requestDrafts('helper', [], 'b1', LATER)

    expect([queued, otherAgent, none]).toEqual([0, 0, 0])
    expect(await draftJobsOf(ctx)).toMatchObject({ queued: 0 })
    expect(await draftOf(ctx, open)).toBeUndefined()
  })

  test('refuses a batch longer than its column, with nothing written', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()

    await expect(ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b'.repeat(65), LATER)).rejects.toThrow(/batch holds at most 64/u)

    expect(await draftOf(ctx, first)).toBeUndefined()
  })
})

describe('flywheelStoreCases.recordDraft', () => {
  test('makes the draft ready, ends the job done, and charges the tokens when the lease owns the job', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER)
    const usedBefore = (await ctx.flywheelStoreAgents.list(LATER)).find(agent => agent.agentId === 'helper')?.usedTokensToday

    const written = await ctx.flywheelStoreCases.recordDraft(await claimDraftJob(ctx), DRAFTING, LATER + MINUTE_MS, 4_000)

    expect(written).toBe(true)
    expect(await draftOf(ctx, first)).toEqual({ status: 'ready', draft: DRAFTING.draft })
    const { jobs } = await ctx.flywheelStoreJobs.list({ kinds: ['draft'], limit: 10 })
    expect(jobs).toMatchObject([{ status: 'done', usedTokens: 900, durationMs: 4_000 }])
    expect((await ctx.flywheelStoreAgents.list(LATER + MINUTE_MS)).find(agent => agent.agentId === 'helper')?.usedTokensToday).toBe((usedBefore ?? 0) + 900)
  })

  test('writes nothing but the tokens and answers false when a later lease owns the job', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER)
    const lapsed = await claimDraftJob(ctx)
    const current = await claimDraftJob(ctx, LATER + 5 * MINUTE_MS)

    const stale = await ctx.flywheelStoreCases.recordDraft(lapsed, DRAFTING, LATER + 6 * MINUTE_MS)

    expect(stale).toBe(false)
    expect(await draftOf(ctx, first)).toEqual({ status: 'queued' })
    const { jobs } = await ctx.flywheelStoreJobs.list({ kinds: ['draft'], limit: 10 })
    expect(jobs).toMatchObject([{ id: current.job.id, status: 'running', usedTokens: 900 }])
  })

  test('keeps no draft on an issue whose case was written while the job ran, and still ends the job', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER)
    const claim = await claimDraftJob(ctx)
    await ctx.flywheelStoreCases.link('helper', first.id, 'flywheel-case-1', LATER + 1)

    const written = await ctx.flywheelStoreCases.recordDraft(claim, DRAFTING, LATER + MINUTE_MS)

    expect(written).toBe(true)
    expect(await ctx.flywheelStoreIssues.read('helper', first.id)).not.toHaveProperty('caseDraft')
    expect(await draftJobsOf(ctx)).toMatchObject({ done: 1, running: 0 })
  })

  test('keeps the stamp of what made the draft with the ready draft', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER)
    const stamp = { model: 'mock/judge', rubricVersion: '1', promptVersion: '7' }

    await ctx.flywheelStoreCases.recordDraft(await claimDraftJob(ctx), { ...DRAFTING, stamp }, LATER + MINUTE_MS)

    expect(await draftOf(ctx, first)).toEqual({ status: 'ready', draft: DRAFTING.draft, stamp })
  })

  test.each(['rejected', 'pending'] as const)('marks the queued draft failed, not ready, on an issue a person decided as %s while the job ran, and still ends the job', async (state) => {
    const { ctx, first } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER)
    const claim = await claimDraftJob(ctx)
    await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: first.id, state, actor: 'bob' }, LATER + 1)

    const written = await ctx.flywheelStoreCases.recordDraft(claim, DRAFTING, LATER + MINUTE_MS)

    expect(written).toBe(true)
    expect(await draftOf(ctx, first)).toEqual({ status: 'failed', errorCode: 'status_not_allowed' })
    expect(await draftJobsOf(ctx)).toMatchObject({ done: 1, running: 0 })
    const { jobs } = await ctx.flywheelStoreJobs.list({ kinds: ['draft'], limit: 10 })
    expect(jobs).toMatchObject([{ status: 'done', usedTokens: 900 }])
  })

  test('refuses the lease of a job that is not a draft job', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)

    await expect(ctx.flywheelStoreCases.recordDraft(await claimReviewJob(ctx), DRAFTING, LATER)).rejects.toThrow(/is a review job; only a draft job writes an eval case draft/u)
  })
})

describe('a draft job that ends without a draft', () => {
  test('leaves the draft failed with the job\'s error code when the job fails', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER)

    await ctx.flywheelStoreJobs.finish(await claimDraftJob(ctx), { status: 'failed', now: LATER + MINUTE_MS, durationMs: 1_000, usedTokens: 300, errorCode: 'invalid_output' })

    expect(await draftOf(ctx, first)).toEqual({ status: 'failed', errorCode: 'invalid_output' })
  })

  test('leaves the draft failed as job_ended when the job is cancelled without a code', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER)

    await ctx.flywheelStoreJobs.finish(await claimDraftJob(ctx), { status: 'cancelled', now: LATER + MINUTE_MS, durationMs: 1_000, usedTokens: 0 })

    expect(await draftOf(ctx, first)).toEqual({ status: 'failed', errorCode: 'job_ended' })
  })

  test('leaves the draft failed as expired when the job is given up, and a draft already written as it is', async () => {
    const { ctx, first, second } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER)
    await ctx.flywheelStoreCases.recordDraft(await claimDraftJob(ctx), DRAFTING, LATER + MINUTE_MS)
    await ctx.flywheelStoreCases.requestDrafts('helper', [second.id], 'b2', LATER + MINUTE_MS)

    const abandoned = await ctx.flywheelStoreJobs.abandon({ createdBefore: LATER + DAY_MS, now: LATER + DAY_MS })

    expect(abandoned).toBe(1)
    expect(await draftOf(ctx, first)).toEqual({ status: 'ready', draft: DRAFTING.draft })
    expect(await draftOf(ctx, second)).toEqual({ status: 'failed', errorCode: 'expired' })
  })

  test('leaves the draft queued when the job is put back to run again', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER)

    await ctx.flywheelStoreJobs.defer(await claimDraftJob(ctx), { now: LATER + MINUTE_MS, runAfter: LATER + 2 * MINUTE_MS, usedTokens: 0, errorCode: 'rate_limited', countsAsAttempt: true })

    expect(await draftOf(ctx, first)).toEqual({ status: 'queued' })
  })
})

describe('flywheelStoreCases.link', () => {
  test('makes a confirmed issue converted with its case id and clears its draft', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreCases.requestDrafts('helper', [first.id], 'b1', LATER)
    await ctx.flywheelStoreCases.recordDraft(await claimDraftJob(ctx), DRAFTING, LATER + MINUTE_MS)

    const linked = await ctx.flywheelStoreCases.link('helper', first.id, 'flywheel-case-1', LATER + 2 * MINUTE_MS)

    expect(linked).toBe('linked')
    const issue = await ctx.flywheelStoreIssues.read('helper', first.id)
    expect(issue).toMatchObject({ status: 'converted', caseId: 'flywheel-case-1', convertedAt: LATER + 2 * MINUTE_MS, confirmState: 'confirmed' })
    expect(issue).not.toHaveProperty('caseDraft')
  })

  test('leaves a reopened issue reopened when its case is written', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()
    await ctx.flywheelStoreIssues.markFixed('helper', [first.id], 'v2', LATER)
    await ctx.flywheelStoreIssues.verify('helper', [first.id], 'reopened', LATER + 1)

    const linked = await ctx.flywheelStoreCases.link('helper', first.id, 'flywheel-case-1', LATER + 2)

    expect(linked).toBe('linked')
    expect(await ctx.flywheelStoreIssues.read('helper', first.id)).toMatchObject({ status: 'reopened', caseId: 'flywheel-case-1', convertedAt: LATER + 2 })
  })

  test('refuses an open issue and an issue that has a case, and knows no issue of another agent', async () => {
    const { ctx, first, open } = await hostWithConfirmedIssues()
    await syncHelper(ctx, 'other')
    await ctx.flywheelStoreCases.link('helper', first.id, 'flywheel-case-1', LATER)

    expect(await ctx.flywheelStoreCases.link('helper', open.id, 'flywheel-case-3', LATER + 1)).toBe('status_not_allowed')
    expect(await ctx.flywheelStoreCases.link('helper', first.id, 'flywheel-case-9', LATER + 1)).toBe('status_not_allowed')
    expect(await ctx.flywheelStoreCases.link('other', first.id, 'flywheel-case-9', LATER + 1)).toBe('not_found')
    expect(await ctx.flywheelStoreIssues.read('helper', first.id)).toMatchObject({ caseId: 'flywheel-case-1', convertedAt: LATER })
    expect(await ctx.flywheelStoreIssues.read('helper', open.id)).toMatchObject({ status: 'open' })
  })

  test('refuses a case id longer than its column, with nothing written', async () => {
    const { ctx, first } = await hostWithConfirmedIssues()

    await expect(ctx.flywheelStoreCases.link('helper', first.id, 'c'.repeat(65), LATER)).rejects.toThrow(/case_id holds at most 64/u)

    expect(await ctx.flywheelStoreIssues.read('helper', first.id)).toMatchObject({ status: 'confirmed' })
  })
})
