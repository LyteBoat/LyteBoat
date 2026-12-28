/**
 * What a person decides about a judged review turn: confirming, rejecting,
 * and taking the decision back, and what each does to the issue's status.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelIssue } from '@lyteboat/contracts/flywheel'
import { MINUTE_MS, MORNING, claimReviewJob, flywheelDatabaseFile, mountFlywheelStore, runOnFlywheelTables, sampleReviewCreation, sampleReviewJudging, syncHelper } from './fixtures/flywheel-store-host.ts'

const LATER = MORNING + 5 * MINUTE_MS

/** A host with agent `helper` and one review of turns 1 and 2: turn 1 judged `bad`, turn 2 still waiting. */
async function hostWithJudgedTurn(): Promise<{ ctx: Context; judged: FlywheelIssue; waiting: FlywheelIssue }> {
  const ctx = await mountFlywheelStore(flywheelDatabaseFile())
  await syncHelper(ctx)
  const { turns } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2]), MORNING)
  await ctx.flywheelStoreReviews.recordTurn(await claimReviewJob(ctx), { kind: 'judged', judging: sampleReviewJudging() }, MORNING + MINUTE_MS)
  const [judged, waiting] = turns
  if (judged === undefined || waiting === undefined) throw new Error('the review has no two turns')
  return { ctx, judged, waiting }
}

describe('flywheelStoreIssues.confirm', () => {
  test('confirming, rejecting, and undoing move the status and say who decided', async () => {
    const { ctx, judged } = await hostWithJudgedTurn()
    const decide = (state: FlywheelIssue['confirmState'], actor: string, now: number) => ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: judged.id, state, actor }, now)

    const confirmed = await decide('confirmed', 'ann', LATER)
    const rejected = await decide('rejected', 'bob', LATER + 1)
    const undone = await decide('pending', 'bob', LATER + 2)

    expect(confirmed).toMatchObject({ status: 'confirmed', confirmState: 'confirmed', confirmedBy: 'ann', confirmedAt: LATER })
    expect(rejected).toMatchObject({ status: 'dismissed', confirmState: 'rejected', confirmedBy: 'bob', confirmedAt: LATER + 1 })
    expect(undone).toMatchObject({ status: 'open', confirmState: 'pending' })
    expect(undone).not.toHaveProperty('confirmedBy')
    expect(undone).not.toHaveProperty('confirmedAt')
    expect(await ctx.flywheelStoreIssues.read('helper', judged.id)).toEqual(undone)
  })

  test('keeps a corrected category and a root cause until they are replaced or removed', async () => {
    const { ctx, judged } = await hostWithJudgedTurn()
    const confirmation = { agentId: 'helper', issueId: judged.id, state: 'confirmed' as const, actor: 'ann' }

    const written = await ctx.flywheelStoreIssues.confirm({ ...confirmation, category: 'tool_misuse', rootCause: 'The lookup tool was called with the wrong order id.' }, LATER)
    const left = await ctx.flywheelStoreIssues.confirm(confirmation, LATER + 1)
    const removed = await ctx.flywheelStoreIssues.confirm({ ...confirmation, category: null, rootCause: '' }, LATER + 2)

    expect(written).toMatchObject({ categoryOverride: 'tool_misuse', failureCategory: 'answer_quality', rootCause: 'The lookup tool was called with the wrong order id.' })
    expect(left).toMatchObject({ categoryOverride: 'tool_misuse', rootCause: 'The lookup tool was called with the wrong order id.' })
    expect(removed).not.toHaveProperty('categoryOverride')
    expect(removed).not.toHaveProperty('rootCause')
  })

  test.each(['converted', 'fixed', 'verified', 'reopened'])('confirming an issue that is %s leaves its status, and neither rejects it nor takes the decision back', async (status) => {
    const { ctx, judged } = await hostWithJudgedTurn()
    await runOnFlywheelTables(ctx, `update flywheel_issues set status = '${status}' where id = '${judged.id}'`)

    const confirmed = await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: judged.id, state: 'confirmed', actor: 'ann' }, LATER)
    const rejected = await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: judged.id, state: 'rejected', actor: 'bob' }, LATER + 1)
    const undone = await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: judged.id, state: 'pending', actor: 'bob' }, LATER + 2)

    expect(confirmed).toMatchObject({ status, confirmState: 'confirmed' })
    expect(rejected).toBe('status_not_allowed')
    expect(undone).toBe('status_not_allowed')
    expect(await ctx.flywheelStoreIssues.read('helper', judged.id)).toEqual(confirmed)
  })

  test('refuses to reject an issue that was verified, and leaves its row as it was', async () => {
    const { ctx, judged } = await hostWithJudgedTurn()
    await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: judged.id, state: 'confirmed', actor: 'ann', rootCause: 'The rule was missing.' }, LATER)
    await ctx.flywheelStoreIssues.markFixed('helper', [judged.id], 'v2', LATER + 1)
    await ctx.flywheelStoreIssues.verify('helper', [judged.id], 'verified', LATER + 2)
    const verified = await ctx.flywheelStoreIssues.read('helper', judged.id)

    const rejected = await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: judged.id, state: 'rejected', actor: 'bob', category: 'other', rootCause: '' }, LATER + 3)

    expect(rejected).toBe('status_not_allowed')
    expect(verified).toMatchObject({ status: 'verified', confirmState: 'confirmed', confirmedBy: 'ann', fixVersion: 'v2', rootCause: 'The rule was missing.' })
    expect(await ctx.flywheelStoreIssues.read('helper', judged.id)).toEqual(verified)
    expect((await ctx.flywheelStoreIssues.list({ agentId: 'helper', limit: 10 })).counts).toMatchObject({ verified: 1, dismissed: 0 })
  })

  test('refuses to take back the confirmation of an issue that has its eval case, and leaves its row as it was', async () => {
    const { ctx, judged } = await hostWithJudgedTurn()
    await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: judged.id, state: 'confirmed', actor: 'ann' }, LATER)
    await ctx.flywheelStoreCases.link('helper', judged.id, 'flywheel-case-1', LATER + 1)
    const converted = await ctx.flywheelStoreIssues.read('helper', judged.id)

    const undone = await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: judged.id, state: 'pending', actor: 'bob' }, LATER + 2)

    expect(undone).toBe('status_not_allowed')
    expect(converted).toMatchObject({ status: 'converted', confirmState: 'confirmed', confirmedBy: 'ann', caseId: 'flywheel-case-1' })
    expect(await ctx.flywheelStoreIssues.read('helper', judged.id)).toEqual(converted)
  })

  test('refuses a turn that has no judgment, and one the agent does not have', async () => {
    const { ctx, judged, waiting } = await hostWithJudgedTurn()
    await syncHelper(ctx, 'other')

    expect(await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: waiting.id, state: 'confirmed', actor: 'ann' }, LATER)).toBe('not_judged')
    expect(await ctx.flywheelStoreIssues.confirm({ agentId: 'other', issueId: judged.id, state: 'confirmed', actor: 'ann' }, LATER)).toBe('not_found')
    expect(await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: 'no-such-issue', state: 'confirmed', actor: 'ann' }, LATER)).toBe('not_found')
    expect(await ctx.flywheelStoreIssues.read('helper', judged.id)).toMatchObject({ status: 'open', confirmState: 'pending' })
  })

  test('refuses an account name longer than its column, with nothing written', async () => {
    const { ctx, judged } = await hostWithJudgedTurn()

    await expect(ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: judged.id, state: 'confirmed', actor: 'a'.repeat(256) }, LATER)).rejects.toThrow(/confirmed_by holds at most 255/u)

    expect(await ctx.flywheelStoreIssues.read('helper', judged.id)).toMatchObject({ status: 'open' })
  })
})

describe('flywheelStoreIssues.read', () => {
  test('reads a review turn by its id and by its review and turn, and none of another agent', async () => {
    const { ctx, judged } = await hostWithJudgedTurn()
    await syncHelper(ctx, 'other')

    const byId = await ctx.flywheelStoreIssues.read('helper', judged.id)
    const byTurn = await ctx.flywheelStoreIssues.read('helper', { reviewId: judged.reviewId, sessionId: 's1', turn: 1 })

    expect(byId).toMatchObject({ id: judged.id, judgeStatus: 'done', verdict: 'bad' })
    expect(byTurn).toEqual(byId)
    expect(await ctx.flywheelStoreIssues.read('other', judged.id)).toBeUndefined()
  })
})
