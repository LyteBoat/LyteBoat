/**
 * What `flywheelStore.purgeExpired` clears of review turns: the question, the
 * judgment, and the eval case draft of a turn asked before the retention,
 * unless a person confirmed the issue and it is not fixed yet; what a person
 * wrote always stays.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { DAY_MS, MINUTE_MS, MORNING, claimReviewJob, flywheelDatabaseFile, mountFlywheelStore, runOnFlywheelTables, sampleReviewCreation, sampleReviewJudging, syncHelper } from './fixtures/flywheel-store-host.ts'

const AFTER_RETENTION = MORNING + 90 * DAY_MS + 10 * MINUTE_MS

/** A host with agent `helper` and one review of turns 1 to 3 of session `s1`, each judged `bad` and holding a queued eval case draft. */
async function hostWithJudgedTurns(): Promise<{ ctx: Context; issueIds: string[] }> {
  const ctx = await mountFlywheelStore(flywheelDatabaseFile())
  await syncHelper(ctx)
  const { turns } = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2, 3]), MORNING)
  for (const _ of turns) await ctx.flywheelStoreReviews.recordTurn(await claimReviewJob(ctx), { kind: 'judged', judging: sampleReviewJudging() }, MORNING + MINUTE_MS)
  await runOnFlywheelTables(ctx, `update flywheel_issues set case_draft = '{"status":"queued"}'`)
  return { ctx, issueIds: turns.map(issue => issue.id) }
}

describe('flywheelStore.purgeExpired and review turns', () => {
  test('clears the long text of an old open turn, keeps a confirmed issue whole, and keeps every root cause', async () => {
    const { ctx, issueIds: [open = '', confirmed = '', dismissed = ''] } = await hostWithJudgedTurns()
    const issues = ctx.flywheelStoreIssues
    await issues.confirm({ agentId: 'helper', issueId: open, state: 'pending', rootCause: 'The order id was misread.', actor: 'ann' }, MORNING + 2 * MINUTE_MS)
    await issues.confirm({ agentId: 'helper', issueId: confirmed, state: 'confirmed', rootCause: 'The lookup skill has no rule for it.', actor: 'ann' }, MORNING + 2 * MINUTE_MS)
    await issues.confirm({ agentId: 'helper', issueId: dismissed, state: 'rejected', rootCause: 'The answer was right.', actor: 'ann' }, MORNING + 2 * MINUTE_MS)

    const purged = await ctx.flywheelStore.purgeExpired(AFTER_RETENTION, 90)

    expect(purged.issues).toBe(2)
    const openTurn = await issues.read('helper', open)
    expect(openTurn).toMatchObject({ status: 'open', verdict: 'bad', score: 2.1, failureCategory: 'answer_quality', rootCause: 'The order id was misread.' })
    for (const cleared of ['questionExcerpt', 'review', 'stamp', 'caseDraft']) expect(openTurn).not.toHaveProperty(cleared)
    expect(await issues.read('helper', dismissed)).toMatchObject({ status: 'dismissed', rootCause: 'The answer was right.' })
    expect(await issues.read('helper', dismissed)).not.toHaveProperty('review')
    expect(await issues.read('helper', confirmed)).toMatchObject({
      status: 'confirmed', questionExcerpt: 'question 2', review: { summary: 'The agent answered another question.' }, caseDraft: { status: 'queued' }, rootCause: 'The lookup skill has no rule for it.',
    })
  })

  test.each([
    ['converted', true], ['reopened', true], ['fixed', false], ['verified', false],
  ])('an old issue that is %s keeps its long text: %s', async (status, kept) => {
    const { ctx, issueIds: [issueId = ''] } = await hostWithJudgedTurns()
    await runOnFlywheelTables(ctx, `update flywheel_issues set status = '${status}', confirm_state = 'confirmed' where id = '${issueId}'`)

    const purged = await ctx.flywheelStore.purgeExpired(AFTER_RETENTION, 90)

    expect(purged.issues).toBe(kept ? 2 : 3)
    expect((await ctx.flywheelStoreIssues.read('helper', issueId))?.review !== undefined).toBe(kept)
  })

  test('leaves a turn asked within the retention, and counts a cleared turn once', async () => {
    const { ctx, issueIds } = await hostWithJudgedTurns()
    // Turn 1 was asked one minute after MORNING, turn 2 two minutes after it.
    const betweenTheFirstTwo = MORNING + 90 * DAY_MS + MINUTE_MS + 1

    const first = await ctx.flywheelStore.purgeExpired(betweenTheFirstTwo, 90)
    const again = await ctx.flywheelStore.purgeExpired(betweenTheFirstTwo, 90)

    expect([first.issues, again.issues]).toEqual([1, 0])
    expect(await ctx.flywheelStoreIssues.read('helper', issueIds[0] ?? '')).not.toHaveProperty('review')
    expect(await ctx.flywheelStoreIssues.read('helper', issueIds[1] ?? '')).toHaveProperty('review')
  })
})
