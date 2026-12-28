/**
 * The issue ledger: which review turns it lists and counts, one session's
 * review turns with the row that stands for each turn, and marking issues
 * fixed, verified, and reopened, which one issue in a status that does not
 * allow the move refuses for all.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelConfirmState, FlywheelIssueStatus } from '@lyteboat/contracts/flywheel'
import { MINUTE_MS, MORNING, flywheelDatabaseFile, mountFlywheelStore, sampleReviewCreation, syncHelper } from './fixtures/flywheel-store-host.ts'
import { judgeReviewTurns, type ReviewTurnEnding } from './fixtures/judged-review-turns.ts'

const LATER = MORNING + 10 * MINUTE_MS
const NO_ISSUES: Record<FlywheelIssueStatus, number> = { open: 0, confirmed: 0, converted: 0, fixed: 0, verified: 0, reopened: 0, dismissed: 0 }

/** A host with agent `helper` and one review of turns 1 onward, each ended as given; the rows' ids by turn. */
async function hostWithReview(endings: readonly ReviewTurnEnding[]): Promise<{ ctx: Context; ids: Map<number, string>; reviewId: string }> {
  const ctx = await mountFlywheelStore(flywheelDatabaseFile())
  await syncHelper(ctx)
  const { review, turns } = await ctx.flywheelStoreReviews.create(sampleReviewCreation(endings.map((_, index) => index + 1)), MORNING)
  await judgeReviewTurns(ctx, endings)
  return { ctx, ids: new Map(turns.map(turn => [turn.turn, turn.id])), reviewId: review.id }
}

/** Write a person's decision about turns of the host's review. */
async function decide(ctx: Context, ids: Map<number, string>, state: FlywheelConfirmState, turns: readonly number[]): Promise<void> {
  for (const turn of turns) await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: ids.get(turn) ?? '', state, actor: 'ann' }, LATER)
}

function idsOf(ids: Map<number, string>, turns: readonly number[]): string[] {
  return turns.map(turn => ids.get(turn) ?? `no turn ${String(turn)}`)
}

describe('flywheelStoreIssues.list', () => {
  test('lists the turns that ask for a decision and those a person accepted, the newest question first, without the good, the unjudged, and the dismissed', async () => {
    const { ctx, ids } = await hostWithReview([{ verdict: 'bad' }, { verdict: 'good' }, { verdict: 'fair' }, { verdict: 'uncertain' }, { verdict: 'bad' }, { verdict: 'bad' }, 'waiting'])
    await decide(ctx, ids, 'confirmed', [5])
    await decide(ctx, ids, 'rejected', [6])

    const { counts, issues } = await ctx.flywheelStoreIssues.list({ agentId: 'helper', limit: 10 })

    expect(issues.map(issue => [issue.turn, issue.status, issue.verdict])).toEqual([[5, 'confirmed', 'bad'], [4, 'open', 'uncertain'], [3, 'open', 'fair'], [1, 'open', 'bad']])
    expect(counts).toEqual({ ...NO_ISSUES, open: 3, confirmed: 1, dismissed: 1 })
  })

  test('counts a good turn a person confirmed as an issue, since it is past open', async () => {
    const { ctx, ids } = await hostWithReview([{ verdict: 'good' }])
    await decide(ctx, ids, 'confirmed', [1])

    const { counts, issues } = await ctx.flywheelStoreIssues.list({ agentId: 'helper', limit: 10 })

    expect(issues.map(issue => [issue.turn, issue.status])).toEqual([[1, 'confirmed']])
    expect(counts).toEqual({ ...NO_ISSUES, confirmed: 1 })
  })

  test('narrows to the statuses given, the dismissed among them, and counts the whole ledger whatever they are', async () => {
    const { ctx, ids } = await hostWithReview([{ verdict: 'bad' }, { verdict: 'fair' }, { verdict: 'bad' }, { verdict: 'good' }])
    await decide(ctx, ids, 'confirmed', [2])
    await decide(ctx, ids, 'rejected', [3])
    const listed = async (statuses: FlywheelIssueStatus[]) => {
      const { counts, issues } = await ctx.flywheelStoreIssues.list({ agentId: 'helper', statuses, limit: 10 })
      return { counts, turns: issues.map(issue => issue.turn) }
    }
    const counts = { ...NO_ISSUES, open: 1, confirmed: 1, dismissed: 1 }

    expect(await listed(['confirmed'])).toEqual({ counts, turns: [2] })
    expect(await listed(['dismissed'])).toEqual({ counts, turns: [3] })
    // The good turn 4 is open and no issue.
    expect(await listed(['open', 'dismissed'])).toEqual({ counts, turns: [3, 1] })
    expect(await listed(['fixed'])).toEqual({ counts, turns: [] })
    expect(await listed([])).toEqual({ counts, turns: [] })
  })

  test('cuts the list to its limit, and lists nothing of another agent', async () => {
    const { ctx } = await hostWithReview([{ verdict: 'bad' }, { verdict: 'bad' }, { verdict: 'bad' }])
    await syncHelper(ctx, 'other')

    expect((await ctx.flywheelStoreIssues.list({ agentId: 'helper', limit: 2 })).issues.map(issue => issue.turn)).toEqual([3, 2])
    expect(await ctx.flywheelStoreIssues.list({ agentId: 'other', limit: 10 })).toEqual({ counts: NO_ISSUES, issues: [] })
  })

  test('lists every review turn of one session, issue or not, and none of another session', async () => {
    const { ctx } = await hostWithReview([{ verdict: 'good' }, { verdict: 'bad' }, 'waiting'])
    const elsewhere = sampleReviewCreation([1])
    await ctx.flywheelStoreReviews.create({ ...elsewhere, turns: elsewhere.turns.map(turn => ({ ...turn, sessionId: 's2' })) }, LATER)

    const { counts, issues } = await ctx.flywheelStoreIssues.list({ agentId: 'helper', sessionId: 's1', limit: 10 })

    expect(issues.map(issue => [issue.sessionId, issue.turn, issue.judgeStatus])).toEqual([['s1', 3, 'pending'], ['s1', 2, 'done'], ['s1', 1, 'done']])
    expect(counts).toEqual({ ...NO_ISSUES, open: 1 })
  })

  test('of a turn reviewed more than once, answers the row of the latest review that judged it, before a newer row without a judgment', async () => {
    const { ctx, reviewId: first } = await hostWithReview([{ verdict: 'bad' }, { verdict: 'fair' }])
    const second = (await ctx.flywheelStoreReviews.create(sampleReviewCreation([1, 2, 3]), LATER)).review.id
    // The second review judges turn 2 only; its turns 1 and 3 wait.
    await judgeReviewTurns(ctx, ['waiting', { verdict: 'good' }], LATER + MINUTE_MS)
    const third = (await ctx.flywheelStoreReviews.create(sampleReviewCreation([3]), LATER + 2 * MINUTE_MS)).review.id

    const { issues } = await ctx.flywheelStoreIssues.list({ agentId: 'helper', sessionId: 's1', latestPerTurn: true, limit: 10 })

    expect(issues.map(issue => [issue.turn, issue.reviewId, issue.verdict ?? issue.judgeStatus])).toEqual([[3, third, 'pending'], [2, second, 'good'], [1, first, 'bad']])
    expect((await ctx.flywheelStoreIssues.list({ agentId: 'helper', sessionId: 's1', latestPerTurn: true, limit: 2 })).issues.map(issue => issue.turn)).toEqual([3, 2])
    expect((await ctx.flywheelStoreIssues.list({ agentId: 'helper', sessionId: 's1', limit: 10 })).issues).toHaveLength(6)
  })
})

describe('flywheelStoreIssues.markFixed', () => {
  test('marks a confirmed and a reopened issue fixed with the version and the time', async () => {
    const { ctx, ids } = await hostWithReview([{ verdict: 'bad' }, { verdict: 'fair' }])
    await decide(ctx, ids, 'confirmed', [1, 2])
    await ctx.flywheelStoreIssues.markFixed('helper', idsOf(ids, [2]), '1.4.0', LATER)
    await ctx.flywheelStoreIssues.verify('helper', idsOf(ids, [2]), 'reopened', LATER + 1)

    const marked = await ctx.flywheelStoreIssues.markFixed('helper', idsOf(ids, [1, 2]), '1.4.1', LATER + 2)

    expect(marked).toBe(2)
    for (const turn of [1, 2]) {
      expect(await ctx.flywheelStoreIssues.read('helper', ids.get(turn) ?? '')).toMatchObject({ status: 'fixed', fixVersion: '1.4.1', fixedAt: LATER + 2, confirmState: 'confirmed', confirmedBy: 'ann' })
    }
    expect((await ctx.flywheelStoreIssues.list({ agentId: 'helper', limit: 10 })).counts).toEqual({ ...NO_ISSUES, fixed: 2 })
  })

  test.each([
    ['is still open', (ids: Map<number, string>) => idsOf(ids, [1, 2])],
    ['is not the agent\'s', (ids: Map<number, string>) => [...idsOf(ids, [1]), 'no-such-issue']],
  ])('changes nothing when one issue of the batch %s', async (_fault, batch) => {
    const { ctx, ids } = await hostWithReview([{ verdict: 'bad' }, { verdict: 'fair' }])
    await decide(ctx, ids, 'confirmed', [1])

    const marked = await ctx.flywheelStoreIssues.markFixed('helper', batch(ids), '1.4.0', LATER)

    expect(marked).toBe('status_not_allowed')
    expect(await ctx.flywheelStoreIssues.read('helper', ids.get(1) ?? '')).toMatchObject({ status: 'confirmed' })
    expect(await ctx.flywheelStoreIssues.read('helper', ids.get(1) ?? '')).not.toHaveProperty('fixVersion')
    expect(await ctx.flywheelStoreIssues.read('helper', ids.get(2) ?? '')).toMatchObject({ status: 'open' })
  })

  test('refuses another agent\'s issues, and marks none for an empty batch', async () => {
    const { ctx, ids } = await hostWithReview([{ verdict: 'bad' }])
    await syncHelper(ctx, 'other')
    await decide(ctx, ids, 'confirmed', [1])

    expect(await ctx.flywheelStoreIssues.markFixed('other', idsOf(ids, [1]), '1.4.0', LATER)).toBe('status_not_allowed')
    expect(await ctx.flywheelStoreIssues.markFixed('helper', [], '1.4.0', LATER)).toBe(0)
    expect(await ctx.flywheelStoreIssues.read('helper', ids.get(1) ?? '')).toMatchObject({ status: 'confirmed' })
  })

  test('refuses a version longer than its column, with nothing written', async () => {
    const { ctx, ids } = await hostWithReview([{ verdict: 'bad' }])
    await decide(ctx, ids, 'confirmed', [1])

    await expect(ctx.flywheelStoreIssues.markFixed('helper', idsOf(ids, [1]), 'v'.repeat(65), LATER)).rejects.toThrow(/fix_version holds at most 64/u)

    expect(await ctx.flywheelStoreIssues.read('helper', ids.get(1) ?? '')).toMatchObject({ status: 'confirmed' })
  })
})

describe('flywheelStoreIssues.verify', () => {
  test('marks a fixed issue verified, and a fixed and a verified one reopened, with the time', async () => {
    const { ctx, ids } = await hostWithReview([{ verdict: 'bad' }, { verdict: 'fair' }])
    await decide(ctx, ids, 'confirmed', [1, 2])
    await ctx.flywheelStoreIssues.markFixed('helper', idsOf(ids, [1, 2]), '1.4.0', LATER)

    const verified = await ctx.flywheelStoreIssues.verify('helper', idsOf(ids, [1]), 'verified', LATER + 1)
    const afterVerify = await ctx.flywheelStoreIssues.read('helper', ids.get(1) ?? '')
    const reopened = await ctx.flywheelStoreIssues.verify('helper', idsOf(ids, [1, 2]), 'reopened', LATER + 2)

    expect([verified, reopened]).toEqual([1, 2])
    expect(afterVerify).toMatchObject({ status: 'verified', verifiedAt: LATER + 1, fixVersion: '1.4.0', fixedAt: LATER })
    for (const turn of [1, 2]) expect(await ctx.flywheelStoreIssues.read('helper', ids.get(turn) ?? '')).toMatchObject({ status: 'reopened', verifiedAt: LATER + 2, fixVersion: '1.4.0' })
  })

  test.each(['verified', 'reopened'] as const)('changes nothing when one issue of a batch to mark %s was never fixed', async (action) => {
    const { ctx, ids } = await hostWithReview([{ verdict: 'bad' }, { verdict: 'fair' }])
    await decide(ctx, ids, 'confirmed', [1, 2])
    await ctx.flywheelStoreIssues.markFixed('helper', idsOf(ids, [1]), '1.4.0', LATER)

    const moved = await ctx.flywheelStoreIssues.verify('helper', idsOf(ids, [1, 2]), action, LATER + 1)

    expect(moved).toBe('status_not_allowed')
    expect(await ctx.flywheelStoreIssues.read('helper', ids.get(1) ?? '')).toMatchObject({ status: 'fixed' })
    expect(await ctx.flywheelStoreIssues.read('helper', ids.get(1) ?? '')).not.toHaveProperty('verifiedAt')
    expect(await ctx.flywheelStoreIssues.read('helper', ids.get(2) ?? '')).toMatchObject({ status: 'confirmed' })
  })

  test('refuses to verify an issue that is already verified', async () => {
    const { ctx, ids } = await hostWithReview([{ verdict: 'bad' }])
    await decide(ctx, ids, 'confirmed', [1])
    await ctx.flywheelStoreIssues.markFixed('helper', idsOf(ids, [1]), '1.4.0', LATER)
    await ctx.flywheelStoreIssues.verify('helper', idsOf(ids, [1]), 'verified', LATER + 1)

    expect(await ctx.flywheelStoreIssues.verify('helper', idsOf(ids, [1]), 'verified', LATER + 2)).toBe('status_not_allowed')
    expect(await ctx.flywheelStoreIssues.read('helper', ids.get(1) ?? '')).toMatchObject({ status: 'verified', verifiedAt: LATER + 1 })
  })
})
