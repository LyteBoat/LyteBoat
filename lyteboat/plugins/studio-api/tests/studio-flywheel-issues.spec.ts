/**
 * The issue ledger's endpoints over a real listener, for an editor or an
 * admin: the ledger with its counts by status; a person's decision about a
 * review turn, with a corrected category and a root cause, refused once the
 * issue has its case or its fix unless it confirms; marking issues
 * fixed, verified, and reopened, each refused whole when one issue's status
 * does not allow it; a recheck, which starts a review of the turns asked
 * since the fix and needs a scoring process; the audit line of every change;
 * and that a viewer is refused on every one.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { FlywheelTurnReview } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelIssue, StudioFlywheelIssueActionAnswer, StudioFlywheelIssueList } from '@lyteboat/contracts/studio-flywheel'
import { MINUTE_MS, judgedTurn, recordJudgedTurns, studioFlywheelFixture, syncFlywheelAgent } from './studio-flywheel-fixture.ts'
import { reviewJudgedTurns, serveFlywheelAgent } from './studio-flywheel-review-fixture.ts'

type Fixture = Awaited<ReturnType<typeof studioFlywheelFixture>>

const NO_ISSUES = { open: 0, confirmed: 0, converted: 0, fixed: 0, verified: 0, reopened: 0, dismissed: 0 }
const issueAudit = (fixture: Fixture): Record<string, unknown>[] => fixture.audit().filter(line => String(line['action']).startsWith('flywheel.issue.'))

/** The Studio with `alpha` known to the flywheel and one review of its turns 1 onward, judged as given. */
async function fixtureWithReview(reviews: readonly (Partial<FlywheelTurnReview> | 'waiting')[]): Promise<Fixture & { reviewId: string; ids: Map<number, string>; idsOf: (...turns: number[]) => string[] }> {
  const fixture = await studioFlywheelFixture()
  await syncFlywheelAgent(fixture.ctx)
  const { reviewId, ids } = await reviewJudgedTurns(fixture.ctx, reviews)
  return { ...fixture, reviewId, ids, idsOf: (...turns) => turns.map(turn => ids.get(turn) ?? `no turn ${String(turn)}`) }
}

/** Confirm turns of the fixture's review as an editor does. */
async function confirm(fixture: Fixture & { ids: Map<number, string> }, ...turns: number[]): Promise<void> {
  for (const turn of turns) await fixture.post(`flywheel/issues/${fixture.ids.get(turn) ?? ''}/confirm`, { agentId: 'alpha', state: 'confirmed' })
}

describe('flywheel/issues', () => {
  it('lists the issues with their review\'s name, the newest question first, without the good and the dismissed turns, and counts them by status', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }, { verdict: 'good' }, { verdict: 'fair' }, { verdict: 'bad' }])
    const { ctx, get, ids, reviewId } = fixture
    await confirm(fixture, 3)
    await ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: ids.get(4) ?? '', state: 'rejected', actor: 'root' }, Date.now())

    const answer = await get<StudioFlywheelIssueList>('flywheel/issues?agent=alpha', 'admin')

    expect(answer.status).toBe(200)
    expect(answer.body.counts).toEqual({ ...NO_ISSUES, open: 1, confirmed: 1, dismissed: 1 })
    expect(answer.body.issues.map(issue => [issue.turn, issue.status, issue.verdict, issue.reviewId, issue.reviewName, issue.caseFile])).toEqual([
      [3, 'confirmed', 'fair', reviewId, 'Picked turns', null],
      [1, 'open', 'bad', reviewId, 'Picked turns', null],
    ])
  })

  it('narrows to one status, the dismissed too, and keeps the counts of the whole ledger', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }, { verdict: 'fair' }, { verdict: 'bad' }])
    const { ctx, get, ids } = fixture
    await confirm(fixture, 2)
    await ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: ids.get(3) ?? '', state: 'rejected', actor: 'root' }, Date.now())
    const counts = { ...NO_ISSUES, open: 1, confirmed: 1, dismissed: 1 }

    const confirmed = await get<StudioFlywheelIssueList>('flywheel/issues?agent=alpha&status=confirmed', 'admin')
    const dismissed = await get<StudioFlywheelIssueList>('flywheel/issues?agent=alpha&status=dismissed', 'admin')
    const fixed = await get<StudioFlywheelIssueList>('flywheel/issues?agent=alpha&status=fixed', 'admin')

    expect([confirmed.body.counts, dismissed.body.counts, fixed.body.counts]).toEqual([counts, counts, counts])
    expect([confirmed, dismissed, fixed].map(answer => answer.body.issues.map(issue => issue.turn))).toEqual([[2], [3], []])
  })

  it('answers an issue of a deleted review without a review name', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }])
    const { ctx, get, reviewId } = fixture
    await confirm(fixture, 1)
    await ctx.flywheelStoreReviews.remove('alpha', reviewId)

    const { body } = await get<StudioFlywheelIssueList>('flywheel/issues?agent=alpha', 'admin')

    expect(body.issues.map(issue => [issue.turn, issue.status, issue.reviewId, issue.reviewName])).toEqual([[1, 'confirmed', reviewId, null]])
  })

  it('refuses an unknown status as invalid and an unknown agent as not found', async () => {
    const { get } = await fixtureWithReview([{ verdict: 'bad' }])

    expect(await get('flywheel/issues?agent=alpha&status=closed', 'admin')).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(await get('flywheel/issues?agent=nobody', 'admin')).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
  })
})

describe('POST flywheel/issues/:id/confirm', () => {
  it('writes the decision with a corrected category and the root cause as written, answers the issue, and writes it to the audit log', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }])
    const { ctx, post, ids } = fixture
    const issueId = ids.get(1) ?? ''

    const answer = await post<StudioFlywheelIssue>(`flywheel/issues/${issueId}/confirm`, { agentId: 'alpha', state: 'confirmed', category: 'tool_misuse', rootCause: '  The lookup ran with the wrong id.\n' })

    expect(answer.status).toBe(200)
    expect(answer.body).toMatchObject({
      id: issueId, status: 'confirmed', confirmState: 'confirmed', confirmedBy: 'root', failureCategory: 'answer_quality', categoryOverride: 'tool_misuse',
      rootCause: '  The lookup ran with the wrong id.\n', reviewName: 'Picked turns', caseFile: null,
    })
    expect(await ctx.flywheelStoreIssues.read('alpha', issueId)).toMatchObject({ status: 'confirmed', categoryOverride: 'tool_misuse' })
    expect(issueAudit(fixture)).toMatchObject([{ actor: 'root', action: 'flywheel.issue.confirm', agentId: 'alpha', issueId, state: 'confirmed' }])
  })

  it('takes a correction back with a null category, rejects, and undoes the decision', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }])
    const { post, ids } = fixture
    const path = `flywheel/issues/${ids.get(1) ?? ''}/confirm`
    await post(path, { agentId: 'alpha', state: 'confirmed', category: 'tool_misuse', rootCause: 'A wrong id.' })

    const cleared = await post<StudioFlywheelIssue>(path, { agentId: 'alpha', state: 'confirmed', category: null })
    const rejected = await post<StudioFlywheelIssue>(path, { agentId: 'alpha', state: 'rejected' })
    const undone = await post<StudioFlywheelIssue>(path, { agentId: 'alpha', state: 'pending' })

    expect(cleared.body).toMatchObject({ status: 'confirmed', rootCause: 'A wrong id.' })
    expect(cleared.body).not.toHaveProperty('categoryOverride')
    expect(rejected.body).toMatchObject({ status: 'dismissed', confirmState: 'rejected' })
    expect(undone.body).toMatchObject({ status: 'open', confirmState: 'pending' })
    expect(issueAudit(fixture).map(line => line['state'])).toEqual(['confirmed', 'confirmed', 'rejected', 'pending'])
  })

  it('refuses as a conflict that names the status a rejection and an undo of an issue that has its fix, changes and audits nothing, and still takes a root cause with its confirmation', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }])
    const { ctx, post, ids, idsOf } = fixture
    const issueId = ids.get(1) ?? ''
    const path = `flywheel/issues/${issueId}/confirm`
    await confirm(fixture, 1)
    await post('flywheel/issues/fix', { agentId: 'alpha', issueIds: idsOf(1), fixVersion: '1.4.0' })
    const auditedBefore = issueAudit(fixture).length

    const rejected = await post<{ error: { code: string; message: string } }>(path, { agentId: 'alpha', state: 'rejected' })
    const undone = await post<{ error: { code: string; message: string } }>(path, { agentId: 'alpha', state: 'pending' })

    expect([rejected.status, undone.status]).toEqual([409, 409])
    expect(rejected.body.error).toEqual({ code: 'conflict', message: `issue ${issueId} is fixed: an issue that has its eval case or its fix is not rejected; nothing was changed` })
    expect(undone.body.error).toEqual({ code: 'conflict', message: `issue ${issueId} is fixed: an issue that has its eval case or its fix is not set back to undecided; nothing was changed` })
    expect(await ctx.flywheelStoreIssues.read('alpha', issueId)).toMatchObject({ status: 'fixed', confirmState: 'confirmed', fixVersion: '1.4.0' })
    expect(issueAudit(fixture)).toHaveLength(auditedBefore)
    expect(await post<StudioFlywheelIssue>(path, { agentId: 'alpha', state: 'confirmed', rootCause: 'A wrong id.' })).toMatchObject({ status: 200, body: { status: 'fixed', rootCause: 'A wrong id.' } })
  })

  it('refuses as a conflict a rejection of an issue that has its eval case', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }])
    const { ctx, post, ids } = fixture
    const issueId = ids.get(1) ?? ''
    await confirm(fixture, 1)
    await ctx.flywheelStoreCases.link('alpha', issueId, 'flywheel-earlier', Date.now())

    const rejected = await post<{ error: { code: string; message: string } }>(`flywheel/issues/${issueId}/confirm`, { agentId: 'alpha', state: 'rejected' })

    expect(rejected).toMatchObject({ status: 409, body: { error: { code: 'conflict', message: expect.stringContaining(`issue ${issueId} is converted`) } } })
    expect(await ctx.flywheelStoreIssues.read('alpha', issueId)).toMatchObject({ status: 'converted', caseId: 'flywheel-earlier' })
  })

  it('refuses a turn without a judgment as a conflict, an unknown turn as not found, and a malformed body as invalid, with no audit line', async () => {
    const fixture = await fixtureWithReview(['waiting'])
    const { post, ids, studio } = fixture

    expect(await post(`flywheel/issues/${ids.get(1) ?? ''}/confirm`, { agentId: 'alpha', state: 'confirmed' })).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
    expect(await post('flywheel/issues/no-such-issue/confirm', { agentId: 'alpha', state: 'confirmed' })).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(await post(`flywheel/issues/${ids.get(1) ?? ''}/confirm`, { agentId: 'alpha', state: 'maybe' })).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(await post(`flywheel/issues/${ids.get(1) ?? ''}/confirm`, { agentId: 'alpha', state: 'confirmed', category: 'typo' })).toMatchObject({ status: 400 })
    expect(await post(`flywheel/issues/${ids.get(1) ?? ''}/confirm`, { agentId: 'nobody', state: 'confirmed' })).toMatchObject({ status: 404 })
    expect(existsSync(join(studio.studioDir, 'audit.jsonl'))).toBe(false)
  })
})

describe('POST flywheel/issues/fix', () => {
  it('marks the confirmed issues fixed in the version, answers how many, and writes it to the audit log', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }, { verdict: 'fair' }])
    const { ctx, post, idsOf } = fixture
    await confirm(fixture, 1, 2)

    const answer = await post<StudioFlywheelIssueActionAnswer>('flywheel/issues/fix', { agentId: 'alpha', issueIds: idsOf(1, 2), fixVersion: '1.4.0' })

    expect(answer).toEqual({ status: 200, body: { updated: 2, reviewId: null } })
    expect((await ctx.flywheelStoreIssues.list({ agentId: 'alpha', limit: 10 })).issues.map(issue => [issue.status, issue.fixVersion])).toEqual([['fixed', '1.4.0'], ['fixed', '1.4.0']])
    expect(issueAudit(fixture).at(-1)).toMatchObject({ actor: 'root', action: 'flywheel.issue.fix', agentId: 'alpha', fixVersion: '1.4.0', issues: 2, issueIds: idsOf(1, 2).join(',') })
  })

  it('is refused whole as a conflict, with nothing changed or audited, when one issue is still open', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }, { verdict: 'fair' }])
    const { ctx, post, idsOf } = fixture
    await confirm(fixture, 1)

    const answer = await post('flywheel/issues/fix', { agentId: 'alpha', issueIds: idsOf(1, 2), fixVersion: '1.4.0' })

    expect(answer).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
    expect((await ctx.flywheelStoreIssues.list({ agentId: 'alpha', limit: 10 })).counts).toEqual({ ...NO_ISSUES, open: 1, confirmed: 1 })
    expect(issueAudit(fixture).filter(line => line['action'] === 'flywheel.issue.fix')).toEqual([])
  })

  it.each([
    ['no issue', { agentId: 'alpha', issueIds: [], fixVersion: '1.4.0' }],
    ['no version', { agentId: 'alpha', issueIds: ['a'], fixVersion: '' }],
    ['a version longer than 64 characters', { agentId: 'alpha', issueIds: ['a'], fixVersion: 'v'.repeat(65) }],
    ['more than 300 issues', { agentId: 'alpha', issueIds: Array.from({ length: 301 }, (_, index) => `issue-${String(index)}`), fixVersion: '1.4.0' }],
  ])('refuses a request with %s as invalid', async (_fault, request) => {
    const { post } = await fixtureWithReview([{ verdict: 'bad' }])

    expect(await post('flywheel/issues/fix', request)).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
  })
})

describe('POST flywheel/issues/verify', () => {
  it('marks fixed issues verified and reopened, answers how many, and writes each to the audit log', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }, { verdict: 'fair' }])
    const { ctx, post, idsOf } = fixture
    await confirm(fixture, 1, 2)
    await post('flywheel/issues/fix', { agentId: 'alpha', issueIds: idsOf(1, 2), fixVersion: '1.4.0' })

    const verified = await post<StudioFlywheelIssueActionAnswer>('flywheel/issues/verify', { agentId: 'alpha', issueIds: idsOf(1), action: 'verified' })
    const reopened = await post<StudioFlywheelIssueActionAnswer>('flywheel/issues/verify', { agentId: 'alpha', issueIds: idsOf(1, 2), action: 'reopened' })

    expect(verified).toEqual({ status: 200, body: { updated: 1, reviewId: null } })
    expect(reopened).toEqual({ status: 200, body: { updated: 2, reviewId: null } })
    expect((await ctx.flywheelStoreIssues.list({ agentId: 'alpha', limit: 10 })).counts).toEqual({ ...NO_ISSUES, reopened: 2 })
    expect(issueAudit(fixture).filter(line => line['action'] === 'flywheel.issue.verify')).toMatchObject([
      { actor: 'root', agentId: 'alpha', verification: 'verified', issues: 1, issueIds: idsOf(1).join(',') },
      { actor: 'root', agentId: 'alpha', verification: 'reopened', issues: 2, issueIds: idsOf(1, 2).join(',') },
    ])
  })

  it.each(['verified', 'reopened', 'recheck'])('refuses %s whole as a conflict, with nothing changed or audited, when one issue was never fixed', async (action) => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }, { verdict: 'fair' }])
    const { ctx, post, idsOf } = fixture
    await confirm(fixture, 1, 2)
    await post('flywheel/issues/fix', { agentId: 'alpha', issueIds: idsOf(1), fixVersion: '1.4.0' })
    await serveFlywheelAgent(ctx)

    const answer = await post('flywheel/issues/verify', { agentId: 'alpha', issueIds: idsOf(1, 2), action })

    expect(answer).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
    expect((await ctx.flywheelStoreIssues.list({ agentId: 'alpha', limit: 10 })).counts).toEqual({ ...NO_ISSUES, confirmed: 1, fixed: 1 })
    expect(await ctx.flywheelStoreReviews.list('alpha')).toHaveLength(1)
    expect(issueAudit(fixture).filter(line => line['action'] === 'flywheel.issue.verify')).toEqual([])
  })

  it('starts a recheck: a review of the judged turns asked since the earliest fix, named for the fix versions, that changes no issue', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }, { verdict: 'fair' }])
    const { ctx, post, idsOf } = fixture
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2)])
    await confirm(fixture, 1, 2)
    await post('flywheel/issues/fix', { agentId: 'alpha', issueIds: idsOf(1), fixVersion: '1.4.1' })
    await post('flywheel/issues/fix', { agentId: 'alpha', issueIds: idsOf(2), fixVersion: '1.4.0' })
    const afterFix = Date.now() + MINUTE_MS
    await recordJudgedTurns(ctx, [
      judgedTurn(7, { score: 4.6 }, { askedAt: afterFix }),
      judgedTurn(8, { score: 1.2, verdict: 'bad' }, { askedAt: afterFix + MINUTE_MS }),
    ])
    await serveFlywheelAgent(ctx)

    const answer = await post<StudioFlywheelIssueActionAnswer>('flywheel/issues/verify', { agentId: 'alpha', issueIds: idsOf(1, 2), action: 'recheck' })

    expect(answer).toEqual({ status: 200, body: { updated: 0, reviewId: expect.any(String) } })
    const reviewId = answer.body.reviewId ?? ''
    expect((await ctx.flywheelStoreReviews.read('alpha', reviewId))?.review).toMatchObject({
      kind: 'recheck', name: '修复复检 · 1.4.0, 1.4.1', status: 'running', createdBy: 'root', scope: { requestedTurns: 2, turnLimit: 200, fixVersions: ['1.4.0', '1.4.1'] },
    })
    expect((await ctx.flywheelStoreReviews.turns({ agentId: 'alpha', reviewId })).map(turn => turn.turn).toSorted()).toEqual([7, 8])
    expect((await ctx.flywheelStoreIssues.list({ agentId: 'alpha', limit: 10 })).counts).toEqual({ ...NO_ISSUES, fixed: 2 })
    expect(issueAudit(fixture).at(-1)).toMatchObject({ actor: 'root', action: 'flywheel.issue.verify', agentId: 'alpha', verification: 'recheck', reviewId, issues: 2 })
  })

  it('rechecks no more turns than the deployment lets one review hold, the lowest-scored first', async () => {
    const fixture = await studioFlywheelFixture({ config: { flywheelReviewMaxTurns: 1 } })
    const { ctx, post } = fixture
    await syncFlywheelAgent(ctx)
    const { ids } = await reviewJudgedTurns(ctx, [{ verdict: 'bad' }])
    const issueIds = [ids.get(1) ?? '']
    await post(`flywheel/issues/${issueIds[0] ?? ''}/confirm`, { agentId: 'alpha', state: 'confirmed' })
    await post('flywheel/issues/fix', { agentId: 'alpha', issueIds, fixVersion: '1.4.0' })
    const afterFix = Date.now() + MINUTE_MS
    await recordJudgedTurns(ctx, [judgedTurn(7, { score: 4.6 }, { askedAt: afterFix }), judgedTurn(8, { score: 1.2, verdict: 'bad' }, { askedAt: afterFix + MINUTE_MS })])
    await serveFlywheelAgent(ctx)

    const answer = await post<StudioFlywheelIssueActionAnswer>('flywheel/issues/verify', { agentId: 'alpha', issueIds, action: 'recheck' })

    const reviewId = answer.body.reviewId ?? ''
    expect((await ctx.flywheelStoreReviews.read('alpha', reviewId))?.review).toMatchObject({ kind: 'recheck', scope: { requestedTurns: 1, turnLimit: 1 } })
    expect((await ctx.flywheelStoreReviews.turns({ agentId: 'alpha', reviewId })).map(turn => turn.turn)).toEqual([8])
  })

  it('refuses a recheck as a conflict when no judged turn was asked since the fix', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }])
    const { ctx, post, idsOf } = fixture
    await recordJudgedTurns(ctx, [judgedTurn(1)])
    await confirm(fixture, 1)
    await post('flywheel/issues/fix', { agentId: 'alpha', issueIds: idsOf(1), fixVersion: '1.4.0' })
    await serveFlywheelAgent(ctx)

    const answer = await post('flywheel/issues/verify', { agentId: 'alpha', issueIds: idsOf(1), action: 'recheck' })

    expect(answer).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
    expect(await ctx.flywheelStoreReviews.list('alpha')).toHaveLength(1)
  })

  it('refuses a recheck while no scoring process serves the agent', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }])
    const { ctx, post, idsOf } = fixture
    await confirm(fixture, 1)
    await post('flywheel/issues/fix', { agentId: 'alpha', issueIds: idsOf(1), fixVersion: '1.4.0' })

    const answer = await post('flywheel/issues/verify', { agentId: 'alpha', issueIds: idsOf(1), action: 'recheck' })

    expect(answer).toMatchObject({ status: 412, body: { error: { code: 'precondition_failed' } } })
    expect(await ctx.flywheelStoreReviews.list('alpha')).toHaveLength(1)
  })

  it('refuses an unknown action as invalid', async () => {
    const { post, idsOf } = await fixtureWithReview([{ verdict: 'bad' }])

    expect(await post('flywheel/issues/verify', { agentId: 'alpha', issueIds: idsOf(1), action: 'close' })).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
  })
})

describe('a viewer and the issue ledger\'s endpoints', () => {
  it('is refused on every one, and nothing changes', async () => {
    const fixture = await fixtureWithReview([{ verdict: 'bad' }])
    const { ctx, get, post, idsOf, studio } = fixture
    const [issueId = ''] = idsOf(1)

    const answers = [
      await get('flywheel/issues?agent=alpha'),
      await post(`flywheel/issues/${issueId}/confirm`, { agentId: 'alpha', state: 'confirmed' }, 'viewer'),
      await post('flywheel/issues/fix', { agentId: 'alpha', issueIds: [issueId], fixVersion: '1.4.0' }, 'viewer'),
      await post('flywheel/issues/verify', { agentId: 'alpha', issueIds: [issueId], action: 'verified' }, 'viewer'),
      await post('flywheel/issues/verify', { agentId: 'alpha', issueIds: [issueId], action: 'recheck' }, 'viewer'),
    ]

    expect(answers.map(answer => answer.status)).toEqual([403, 403, 403, 403, 403])
    for (const answer of answers) expect(answer.body).toMatchObject({ error: { code: 'forbidden' } })
    expect(await ctx.flywheelStoreIssues.read('alpha', issueId)).toMatchObject({ status: 'open', confirmState: 'pending' })
    expect(existsSync(join(studio.studioDir, 'audit.jsonl'))).toBe(false)
  })
})
