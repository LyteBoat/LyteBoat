/**
 * The endpoints that turn an issue into an eval case, over a real listener:
 * the draft read off the session log with its texts redacted, the model's
 * draft once the scoring process wrote it, asking for that draft, and writing
 * the case into the agent's `evals/` directory, with every refusal that
 * leaves no file behind: what a redaction would match, a skill or a tool the
 * agent does not have, the logged request's own values until their places
 * are acknowledged, a directory that cannot take the file, and a case that
 * fails while the others of its request stand.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import type { JsonValue } from '@lyteboat/contracts'
import type { FlywheelCaseDrafting, FlywheelIssue, FlywheelJobClaim, FlywheelReviewJudging } from '@lyteboat/contracts/flywheel'
import type { StudioEvalCasesAnswer, StudioEvalExpect } from '@lyteboat/contracts/studio'
import type { StudioFlywheelCaseDraftAnswer, StudioFlywheelCaseRefusal, StudioFlywheelCaseWriteAnswer } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_FLYWHEEL_DEFAULT_REDACTIONS } from '../src/studio-flywheel-redaction.ts'
import type { StudioFixture } from './studio-fixture.ts'
import { MINUTE_MS, MORNING, studioFlywheelFixture, syncFlywheelAgent } from './studio-flywheel-fixture.ts'

type CasesFixture = Awaited<ReturnType<typeof studioFlywheelFixture>>

const QUESTIONS = ['hello', 'what can you do', 'my number is 13800138000', 'mail the receipt to pat@mail.example.org', 'where is order 7 of account 6222020200012345']
const REDACTED_TURNS = [{ message: 'what can you do' }, { message: 'my number is {{PHONE}}' }, { message: 'mail the receipt to {{EMAIL}}' }, { message: 'where is order 7 of account {{ACCOUNT_NO}}' }]
const CONTEXT = { account: 'test-account-1', channel: 'web' }
const EXPECT: StudioEvalExpect = { outcome: 'completed', text: { excludes: ['13800138000'] } }

const JUDGING: FlywheelReviewJudging = {
  review: {
    route: 'quality', verdict: 'bad', score: 2.1,
    dimensions: [{ dimension: 'task_resolution', score: 2, rationale: 'The question stayed open.', evidence: ['where is order 7'] }],
    failureCategory: 'answer_quality', summary: 'The agent answered another question.', nextTurnSignal: 'absent', reusedEvaluation: false,
  },
  stamp: { model: 'mock/judge', rubricVersion: '1', promptVersion: '1' },
  modelCalls: 0,
  usedTokens: 0,
  rawOutputs: [],
}

const DRAFTING: FlywheelCaseDrafting = {
  draft: { contextKeys: ['account', 'channel'], turns: [{ message: 'call me on 13900139000' }, { message: 'where is order 7' }], expect: { skill: 'orders', text: { includes: ['13900139000'] } }, writtenByModel: true },
  modelCalls: 1,
  usedTokens: 800,
}

/** Store a session of an agent (`alpha` when absent) whose turns are the questions, one per turn from 1, each carrying the request context. */
async function storeTurns(studio: StudioFixture, sessionId: string, questions: readonly string[], context: { [key: string]: JsonValue }, agentId = 'alpha'): Promise<void> {
  const events = questions.flatMap((text, position) => {
    const turn = position + 1
    const request = { owner: { kind: 'user', id: 'u1' }, traceId: `t-${String(turn)}`, context }
    return [
      { type: 'turn/start', data: { turn } },
      { type: 'step/start', data: { turn, step: 1 } },
      { type: 'user/message', data: createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user', lyteboatRequest: request } as { kind: 'user' } }), surfaceOp: 'append' },
      { type: 'step/end', data: { turn, step: 1 } },
      { type: 'turn/end', data: { turn, reason: { kind: 'completed' } } },
    ]
  }).map((event, seq) => ({ ...event, seq: SessionSeq(seq), time: 1_000 + seq }) as unknown as SessionEvent)
  const cwd = studio.ctx.agentCatalog.get(agentId)?.workdir
  const handle = await studio.ctx.sessionPersistence.create({ version: SESSION_FORMAT_VERSION, id: SessionId(sessionId), createdAt: 1_000, ...cwd === undefined ? {} : { cwd }, isSeeded: false })
  await handle.append(events)
  await handle.close()
}

/** Review the given turns of session `s1` of an agent (`alpha` when absent), judge each `bad`, and confirm all but those in `leftOpen`. */
async function confirmedIssues(ctx: Context, turns: number[], leftOpen: number[] = [], agentId = 'alpha'): Promise<FlywheelIssue[]> {
  const created = await ctx.flywheelStoreReviews.create({
    agentId, kind: 'selected', name: 'Picked turns', scope: { requestedTurns: turns.length, turnLimit: turns.length }, createdBy: 'root',
    turns: turns.map(turn => ({ sessionId: 's1', turn, askedAt: MORNING + turn * MINUTE_MS, userId: 'u1' })),
  }, MORNING)
  for (const issue of created.turns) {
    const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now: MORNING, leaseMs: MINUTE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['review'] })
    if (claim === undefined) throw new Error('no review job is queued')
    await ctx.flywheelStoreReviews.recordTurn(claim, { kind: 'judged', judging: JUDGING }, MORNING + MINUTE_MS)
    if (!leftOpen.includes(issue.turn)) await ctx.flywheelStoreIssues.confirm({ agentId, issueId: issue.id, state: 'confirmed', actor: 'root' }, MORNING + 2 * MINUTE_MS)
  }
  return created.turns
}

/** The formats written out, as a deployment that configures them has them. */
const CONFIGURED = { flywheelRedactions: [...STUDIO_FLYWHEEL_DEFAULT_REDACTIONS] }

/**
 * A Studio with `alpha` known to the flywheel, the five-turn session `s1`, and its turn 5 a confirmed issue.
 * @param config - the Studio API's settings; the four formats written out when absent.
 */
async function fixtureWithConfirmedIssue(config: { flywheelRedactions?: typeof CONFIGURED.flywheelRedactions } = CONFIGURED): Promise<{ fixture: CasesFixture; issue: FlywheelIssue; evalsDir: string }> {
  const fixture = await studioFlywheelFixture({ config })
  await syncFlywheelAgent(fixture.ctx)
  await storeTurns(fixture.studio, 's1', QUESTIONS, { account: 'acct-88104', channel: 'app' })
  const [issue] = await confirmedIssues(fixture.ctx, [5])
  if (issue === undefined) throw new Error('the review has no turn')
  return { fixture, issue, evalsDir: join(fixture.studio.agentsDir, 'alpha', 'evals') }
}

async function claimDraftJob(ctx: Context): Promise<FlywheelJobClaim> {
  const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'w1', now: Date.now(), leaseMs: MINUTE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['draft'] })
  if (claim === undefined) throw new Error('no draft job is queued')
  return claim
}

const draftPath = (issueId: string, agentId = 'alpha'): string => `flywheel/issues/${issueId}/case-draft?agent=${agentId}`
const caseOf = (issue: FlywheelIssue, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({ issueId: issue.id, context: CONTEXT, turns: [{ message: QUESTIONS[2] }, { message: QUESTIONS[4] }], expect: EXPECT, ...overrides })
const writeCases = (fixture: CasesFixture, cases: unknown[], as: 'admin' | 'viewer' = 'admin') => fixture.post<StudioFlywheelCaseWriteAnswer>('flywheel/issues/cases', { agentId: 'alpha', cases }, as)
const caseFilesOf = (evalsDir: string): string[] => existsSync(evalsDir) ? readdirSync(evalsDir) : []

/** Overwrite a stored session's log with bytes dsh does not read back, so reading the session fails. */
function breakStoredSession(studio: StudioFixture, sessionId: string): void {
  const stored = join(studio.root, 'sessions')
  const logs = readdirSync(stored, { recursive: true, encoding: 'utf8' }).filter(file => file.split(sep).includes(sessionId) && file.includes('.jsonl'))
  if (logs.length === 0) throw new Error(`no stored log of session ${sessionId}`)
  for (const log of logs) writeFileSync(join(stored, log), 'not a session log\n')
}

describe('flywheel/issues/:id/case-draft', () => {
  it('answers the three questions before the turn and the turn\'s own, redacted, with the context\'s key names and no value', async () => {
    const { fixture, issue } = await fixtureWithConfirmedIssue()

    const answer = await fixture.get<StudioFlywheelCaseDraftAnswer>(draftPath(issue.id), 'admin')

    expect(answer).toEqual({
      status: 200,
      body: { draft: { contextKeys: ['account', 'channel'], turns: REDACTED_TURNS, expect: {}, writtenByModel: false }, model: 'none', errorCode: null },
    })
    expect(JSON.stringify(answer.body)).not.toContain('acct-88104')
  })

  it('redacts the four default formats when the deployment configures none', async () => {
    const { fixture, issue } = await fixtureWithConfirmedIssue({})

    const answer = await fixture.get<StudioFlywheelCaseDraftAnswer>(draftPath(issue.id), 'admin')

    expect(answer.body.draft.turns).toEqual(REDACTED_TURNS)
  })

  it('applies a format the deployment adds, in its configured place', async () => {
    const { fixture, issue } = await fixtureWithConfirmedIssue({ flywheelRedactions: [{ name: 'order_ref', pattern: 'order \\d+', placeholder: '{{ORDER_REF}}' }, ...STUDIO_FLYWHEEL_DEFAULT_REDACTIONS] })

    const answer = await fixture.get<StudioFlywheelCaseDraftAnswer>(draftPath(issue.id), 'admin')

    expect(answer.body.draft.turns.at(-1)).toEqual({ message: 'where is {{ORDER_REF}} of account {{ACCOUNT_NO}}' })
  })

  it('says the model\'s draft is queued beside the draft read off the log, then answers the model\'s draft, redacted, once it is written', async () => {
    const { fixture, issue } = await fixtureWithConfirmedIssue()
    await fixture.ctx.flywheelStoreCases.requestDrafts('alpha', [issue.id], 'b1', Date.now())

    const queued = await fixture.get<StudioFlywheelCaseDraftAnswer>(draftPath(issue.id), 'admin')
    await fixture.ctx.flywheelStoreCases.recordDraft(await claimDraftJob(fixture.ctx), DRAFTING, Date.now())
    const ready = await fixture.get<StudioFlywheelCaseDraftAnswer>(draftPath(issue.id), 'admin')

    expect(queued.body).toMatchObject({ draft: { turns: REDACTED_TURNS, writtenByModel: false }, model: 'queued', errorCode: null })
    expect(ready.body).toEqual({
      draft: { contextKeys: ['account', 'channel'], turns: [{ message: 'call me on {{PHONE}}' }, { message: 'where is order 7' }], expect: { skill: 'orders', text: { includes: ['{{PHONE}}'] } }, writtenByModel: true },
      model: 'ready',
      errorCode: null,
    })
  })

  it('answers the draft read off the log with the code the model\'s draft failed with', async () => {
    const { fixture, issue } = await fixtureWithConfirmedIssue()
    await fixture.ctx.flywheelStoreCases.requestDrafts('alpha', [issue.id], 'b1', Date.now())
    await fixture.ctx.flywheelStoreJobs.finish(await claimDraftJob(fixture.ctx), { status: 'failed', now: Date.now(), durationMs: 10, usedTokens: 0, errorCode: 'invalid_output' })

    const answer = await fixture.get<StudioFlywheelCaseDraftAnswer>(draftPath(issue.id), 'admin')

    expect(answer.body).toMatchObject({ draft: { writtenByModel: false }, model: 'failed', errorCode: 'invalid_output' })
  })

  it('refuses as a conflict an issue whose session log is gone, one that is still open, and one that has its case', async () => {
    const fixture = await studioFlywheelFixture()
    await syncFlywheelAgent(fixture.ctx)
    const [noLog, open, converted] = await confirmedIssues(fixture.ctx, [1, 2, 3], [2])
    if (noLog === undefined || open === undefined || converted === undefined) throw new Error('the review has no three turns')
    await fixture.ctx.flywheelStoreCases.link('alpha', converted.id, 'flywheel-earlier', Date.now())

    const answers = [await fixture.get(draftPath(noLog.id), 'admin'), await fixture.get(draftPath(open.id), 'admin'), await fixture.get(draftPath(converted.id), 'admin')]

    expect(answers.map(answer => answer.status)).toEqual([409, 409, 409])
    expect(answers.map(answer => answer.body)).toMatchObject([
      { error: { code: 'conflict', message: expect.stringContaining('no longer holds turn 1') } },
      { error: { code: 'conflict', message: expect.stringContaining('is open') } },
      { error: { code: 'conflict', message: expect.stringContaining('already has the eval case flywheel-earlier') } },
    ])
  })

  it('refuses a viewer, and knows no issue of another agent or of an agent the flywheel does not know', async () => {
    const { fixture, issue } = await fixtureWithConfirmedIssue()
    await syncFlywheelAgent(fixture.ctx, 'beta')

    expect((await fixture.get(draftPath(issue.id), 'viewer')).status).toBe(403)
    expect((await fixture.get(draftPath(issue.id, 'beta'), 'admin')).status).toBe(404)
    expect((await fixture.get(draftPath(issue.id, 'nobody'), 'admin')).status).toBe(404)
    expect((await fixture.get(draftPath('no-such-issue'), 'admin')).status).toBe(404)
  })
})

describe('POST flywheel/issues/case-drafts', () => {
  it('queues the model\'s draft of each issue for the scoring process and writes it to the audit log when a scoring process serves the agent', async () => {
    const { fixture, issue } = await fixtureWithConfirmedIssue()
    await fixture.ctx.flywheelStoreAgents.heartbeat('alpha', { workerId: 'w1', now: Date.now() })

    const answer = await fixture.post('flywheel/issues/case-drafts', { agentId: 'alpha', issueIds: [issue.id, 'no-such-issue'] })

    expect(answer).toEqual({ status: 200, body: { queued: 1 } })
    expect((await fixture.ctx.flywheelStoreIssues.read('alpha', issue.id))?.caseDraft).toEqual({ status: 'queued' })
    expect((await fixture.ctx.flywheelStoreJobs.counts('alpha')).draft).toMatchObject({ queued: 1 })
    expect(fixture.audit().at(-1)).toMatchObject({ actor: 'root', action: 'flywheel.case.draft', agentId: 'alpha', issues: 2, queued: 1 })
  })

  it('refuses while no scoring process serves the agent, and while its scoring is turned off, with nothing queued', async () => {
    const { fixture, issue } = await fixtureWithConfirmedIssue()

    const unserved = await fixture.post('flywheel/issues/case-drafts', { agentId: 'alpha', issueIds: [issue.id] })
    await fixture.ctx.flywheelStoreAgents.heartbeat('alpha', { workerId: 'w1', now: Date.now() })
    await fixture.ctx.flywheelStoreAgents.update('alpha', { enabled: false })
    const disabled = await fixture.post('flywheel/issues/case-drafts', { agentId: 'alpha', issueIds: [issue.id] })

    expect([unserved.status, disabled.status]).toEqual([412, 412])
    expect(unserved.body).toMatchObject({ error: { code: 'precondition_failed' } })
    expect((await fixture.ctx.flywheelStoreJobs.counts('alpha')).draft).toMatchObject({ queued: 0 })
  })

  it('refuses a viewer, and a request without an issue', async () => {
    const { fixture, issue } = await fixtureWithConfirmedIssue()

    expect((await fixture.post('flywheel/issues/case-drafts', { agentId: 'alpha', issueIds: [issue.id] }, 'viewer')).status).toBe(403)
    expect((await fixture.post('flywheel/issues/case-drafts', { agentId: 'alpha', issueIds: [] })).status).toBe(400)
  })
})

describe('POST flywheel/issues/cases', () => {
  it('writes the case into evals/, redacted, links it to the issue, and the eval pages list it without an error', async () => {
    const { fixture, issue, evalsDir } = await fixtureWithConfirmedIssue()
    const caseId = `flywheel-${issue.id.slice(0, 12)}`

    const answer = await writeCases(fixture, [caseOf(issue)])

    expect(answer).toEqual({ status: 200, body: { cases: [{ issueId: issue.id, caseId, file: `evals/${caseId}.yml`, error: null }] } })
    const text = readFileSync(join(evalsDir, `${caseId}.yml`), 'utf8')
    expect(text).toContain('{{PHONE}}')
    expect(text).not.toMatch(/13800138000|6222020200012345|acct-88104/u)
    const listed = await fixture.get<StudioEvalCasesAnswer>('agents/alpha/evals/cases')
    expect(listed.body.files).toEqual([{
      file: `evals/${caseId}.yml`,
      cases: [{
        id: caseId,
        source: { session_id: 's1', turn: 5 },
        context: CONTEXT,
        turns: [{ message: 'my number is {{PHONE}}', expect: {} }, { message: 'where is order 7 of account {{ACCOUNT_NO}}', expect: { outcome: 'completed', text: { excludes: ['{{PHONE}}'] } } }],
      }],
    }])
    expect(await fixture.ctx.flywheelStoreIssues.read('alpha', issue.id)).toMatchObject({ status: 'converted', caseId })
    expect(fixture.audit().at(-1)).toMatchObject({ actor: 'root', action: 'flywheel.case.write', agentId: 'alpha', issueId: issue.id, caseId, file: `evals/${caseId}.yml` })
  })

  it('reports a conflict for an issue whose case is written a second time and leaves the first file byte for byte', async () => {
    const { fixture, issue, evalsDir } = await fixtureWithConfirmedIssue()
    await writeCases(fixture, [caseOf(issue)])
    const [fileName] = caseFilesOf(evalsDir)
    const first = readFileSync(join(evalsDir, fileName ?? ''))

    const again = await writeCases(fixture, [caseOf(issue, { turns: [{ message: 'another question' }] })])

    expect(again.body.cases).toMatchObject([{ issueId: issue.id, caseId: null, file: null, error: expect.stringContaining('already has the eval case') }])
    expect(readFileSync(join(evalsDir, fileName ?? '')).equals(first)).toBe(true)
  })

  it('leaves a file that stands at the case\'s path untouched and the issue confirmed', async () => {
    const { fixture, issue, evalsDir } = await fixtureWithConfirmedIssue()
    mkdirSync(evalsDir)
    writeFileSync(join(evalsDir, `flywheel-${issue.id.slice(0, 12)}.yml`), 'cases:\n  - id: kept\n    turns:\n      - message: hello\n')

    const answer = await writeCases(fixture, [caseOf(issue)])

    expect(answer.body.cases).toMatchObject([{ caseId: null, error: expect.stringContaining('exists already') }])
    expect(answer.body.cases[0]?.error).toContain(`delete evals/flywheel-${issue.id.slice(0, 12)}.yml from the agent's directory and try again`)
    expect(answer.body.cases[0]?.error).not.toContain(fixture.studio.root)
    expect(readFileSync(join(evalsDir, `flywheel-${issue.id.slice(0, 12)}.yml`), 'utf8')).toContain('id: kept')
    expect(await fixture.ctx.flywheelStoreIssues.read('alpha', issue.id)).toMatchObject({ status: 'confirmed' })
  })

  it('writes one case and reports a conflict for every other when the same issue is saved eight times at once', async () => {
    const { fixture, issue, evalsDir } = await fixtureWithConfirmedIssue()

    const answers = await Promise.all(Array.from({ length: 8 }, () => writeCases(fixture, [caseOf(issue)])))

    const written = answers.flatMap(answer => answer.body.cases)
    expect(answers.map(answer => answer.status)).toEqual(Array.from({ length: 8 }, () => 200))
    expect(written.filter(entry => entry.error === null)).toEqual([{ issueId: issue.id, caseId: `flywheel-${issue.id.slice(0, 12)}`, file: `evals/flywheel-${issue.id.slice(0, 12)}.yml`, error: null }])
    expect(written.filter(entry => entry.error !== null).map(entry => /exists already|already has the eval case/u.test(entry.error ?? ''))).toEqual(Array.from({ length: 7 }, () => true))
    expect(caseFilesOf(evalsDir)).toEqual([`flywheel-${issue.id.slice(0, 12)}.yml`])
    expect(await fixture.ctx.flywheelStoreIssues.read('alpha', issue.id)).toMatchObject({ status: 'converted', caseId: `flywheel-${issue.id.slice(0, 12)}` })
  })

  it('refuses a case, and answers the request, when evals of the agent is a file', async () => {
    const { fixture, issue, evalsDir } = await fixtureWithConfirmedIssue()
    writeFileSync(evalsDir, 'not a directory')

    const answer = await writeCases(fixture, [caseOf(issue)])

    expect(answer.status).toBe(200)
    expect(answer.body.cases).toEqual([{ issueId: issue.id, caseId: null, file: null, error: `evals of the agent is a file, not a directory, so evals/flywheel-${issue.id.slice(0, 12)}.yml is not written` }])
    expect(readFileSync(evalsDir, 'utf8')).toBe('not a directory')
    expect(await fixture.ctx.flywheelStoreIssues.read('alpha', issue.id)).toMatchObject({ status: 'confirmed' })
  })

  it('reports a case that fails while it is written as that case\'s error, without the cause, and keeps the cases written before and after it', async () => {
    const fixture = await studioFlywheelFixture()
    await syncFlywheelAgent(fixture.ctx)
    await storeTurns(fixture.studio, 's1', QUESTIONS, {})
    await storeTurns(fixture.studio, 's2', ['hello'], {})
    const [first, second] = await confirmedIssues(fixture.ctx, [1, 3])
    const created = await fixture.ctx.flywheelStoreReviews.create({
      agentId: 'alpha', kind: 'selected', name: 'Another session', scope: { requestedTurns: 1, turnLimit: 1 }, createdBy: 'root', turns: [{ sessionId: 's2', turn: 1, askedAt: MORNING, userId: 'u1' }],
    }, MORNING)
    const [unreadable] = created.turns
    if (first === undefined || second === undefined || unreadable === undefined) throw new Error('the reviews have no three turns')
    const claim = await fixture.ctx.flywheelStoreJobs.claim({ workerId: 'w1', now: MORNING, leaseMs: MINUTE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['review'] })
    if (claim === undefined) throw new Error('no review job is queued')
    await fixture.ctx.flywheelStoreReviews.recordTurn(claim, { kind: 'judged', judging: JUDGING }, MORNING + MINUTE_MS)
    await fixture.ctx.flywheelStoreIssues.confirm({ agentId: 'alpha', issueId: unreadable.id, state: 'confirmed', actor: 'root' }, MORNING + 2 * MINUTE_MS)
    breakStoredSession(fixture.studio, 's2')
    const requested = (issue: FlywheelIssue): Record<string, unknown> => ({ issueId: issue.id, context: {}, turns: [{ message: 'hello' }], expect: EXPECT })

    const answer = await writeCases(fixture, [requested(first), requested(unreadable), requested(second)])

    expect(answer.status).toBe(200)
    expect(answer.body.cases).toEqual([
      { issueId: first.id, caseId: `flywheel-${first.id.slice(0, 12)}`, file: `evals/flywheel-${first.id.slice(0, 12)}.yml`, error: null },
      { issueId: unreadable.id, caseId: null, file: null, error: 'the Studio failed while writing this case, so it is not kept; the Studio\'s log says why' },
      { issueId: second.id, caseId: `flywheel-${second.id.slice(0, 12)}`, file: `evals/flywheel-${second.id.slice(0, 12)}.yml`, error: null },
    ])
    expect(caseFilesOf(join(fixture.studio.agentsDir, 'alpha', 'evals')).sort()).toEqual([`flywheel-${first.id.slice(0, 12)}.yml`, `flywheel-${second.id.slice(0, 12)}.yml`].sort())
    expect(await fixture.ctx.flywheelStoreIssues.read('alpha', unreadable.id)).toMatchObject({ status: 'confirmed' })
  })

  it.each<[string, Record<string, unknown>, string, StudioFlywheelCaseRefusal | undefined]>([
    ['a context key without a value', { context: { account: 'test-account-1', channel: ' ' } }, 'needs a test value for channel', { code: 'context_missing', keys: ['channel'] }],
    ['a missing context key', { context: { account: 'test-account-1' } }, 'needs a test value for channel', { code: 'context_missing', keys: ['channel'] }],
    ['a context key the turn\'s request did not carry', { context: { ...CONTEXT, region: 'north' } }, 'carried no context key region', { code: 'context_unknown', keys: ['region'] }],
    ['a context value shaped like a mobile number', { context: { ...CONTEXT, account: '13800138000' } }, 'context.account looks like a real phone', { code: 'redactable', field: 'context.account', formats: ['phone'] }],
    [
      'a number inside a context value shaped like an account number', { context: { ...CONTEXT, channel: { cards: [6222020200012345] } } },
      'context.channel.cards[0] looks like a real account_no', { code: 'redactable', field: 'context.channel.cards[0]', formats: ['account_no'] },
    ],
    [
      'a key inside a context value shaped like a mobile number', { context: { ...CONTEXT, channel: { name: 'web', owners: { '13800138000': true } } } },
      'key 1 of context.channel.owners looks like a real phone', { code: 'redactable', field: 'context.channel.owners', key: 1, formats: ['phone'] },
    ],
    [
      'a context value equal to the one the logged request carried', { context: { ...CONTEXT, account: 'acct-88104' } },
      'context.account is the value the logged request carried', { code: 'logged_value', paths: ['context.account'] },
    ],
    ['a pattern that holds a mobile number', { expect: { text: { matches: 'total|13800138000' } } }, 'expect.text.matches looks like a real phone', { code: 'redactable', field: 'expect.text.matches', formats: ['phone'] }],
    [
      'a pattern that holds a placeholder', { expect: { text: { matches: 'total|{{PHONE}}' } } },
      'expect.text.matches holds the placeholder {{PHONE}}', { code: 'placeholder_pattern', field: 'expect.text.matches', placeholder: '{{PHONE}}' },
    ],
    ['a skill name shaped like an email address', { expect: { skill: 'pat@mail.example.org' } }, 'expect.skill looks like a real email', { code: 'redactable', field: 'expect.skill', formats: ['email'] }],
    [
      'a tool name that holds a mobile number', { expect: { tools: { not_called: ['lookup', 'lookup_13800138000'] } } },
      'expect.tools.not_called[1] looks like a real phone', { code: 'redactable', field: 'expect.tools.not_called[1]', formats: ['phone'] },
    ],
    ['a card area shaped like an id number', { expect: { cards: { areas: ['110101199003074514'] } } }, 'expect.cards.areas[0] looks like a real id_card', { code: 'redactable', field: 'expect.cards.areas[0]', formats: ['id_card'] }],
    ['a skill of an agent that has none', { expect: { skill: 'orders' } }, 'expect.skill names no skill the agent has', { code: 'unknown_name', field: 'expect.skill', kind: 'skill' }],
    ['a case that expects nothing', { expect: { tools: { called: [] } } }, 'needs at least one expectation', undefined],
  ])('refuses %s, with the parts of the refusal beside its sentence, and makes no file', async (_fault, overrides, error, refusal) => {
    const { fixture, issue, evalsDir } = await fixtureWithConfirmedIssue()

    const answer = await writeCases(fixture, [caseOf(issue, overrides)])

    expect(answer.status).toBe(200)
    expect(answer.body.cases).toMatchObject([{ issueId: issue.id, caseId: null, file: null, error: expect.stringContaining(error) }])
    expect(answer.body.cases[0]?.refusal).toEqual(refusal)
    expect(caseFilesOf(evalsDir)).toEqual([])
    expect(await fixture.ctx.flywheelStoreIssues.read('alpha', issue.id)).toMatchObject({ status: 'confirmed' })
  })

  it('refuses a skill or a tool the agent does not have, a tool it hides among them, naming the field, and writes the case that names the agent\'s own', async () => {
    const fixture = await studioFlywheelFixture({ workspace: true })
    await syncFlywheelAgent(fixture.ctx, 'ledger')
    await storeTurns(fixture.studio, 's1', QUESTIONS, {}, 'ledger')
    const [issue] = await confirmedIssues(fixture.ctx, [1], [], 'ledger')
    if (issue === undefined) throw new Error('the review has no turn')
    // The ledger hides the tools it inherits from the host.
    fixture.ctx.tools.register(defineContentToolFixture({ name: 'host_note', description: 'a tool of the host', parameters: {}, execute: async () => [] }))
    const evalsDir = join(fixture.studio.agentsDir, 'ledger', 'evals')
    const write = (expected: StudioEvalExpect) => fixture.post<StudioFlywheelCaseWriteAnswer>('flywheel/issues/cases', { agentId: 'ledger', cases: [{ issueId: issue.id, context: {}, turns: [{ message: 'hello' }], expect: expected }] })

    const skill = await write({ skill: 'balance-lookpu' })
    const called = await write({ tools: { called: ['ledger_balance', 'ledger_blance'] } })
    const hidden = await write({ tools: { not_called: ['host_note'] } })
    const filesAfterRefusals = caseFilesOf(evalsDir)
    const own = await write({ skill: 'balance-lookup', tools: { called: ['ledger_balance'], not_called: ['ledger_clock'] } })

    expect([skill, called, hidden].map(answer => answer.body.cases[0])).toMatchObject([
      { caseId: null, error: expect.stringContaining('expect.skill names no skill the agent has'), refusal: { code: 'unknown_name', field: 'expect.skill', kind: 'skill' } },
      { caseId: null, error: expect.stringContaining('expect.tools.called[1] names no tool the agent has'), refusal: { code: 'unknown_name', field: 'expect.tools.called[1]', kind: 'tool' } },
      { caseId: null, error: expect.stringContaining('expect.tools.not_called[0] names no tool the agent has'), refusal: { code: 'unknown_name', field: 'expect.tools.not_called[0]', kind: 'tool' } },
    ])
    expect(filesAfterRefusals).toEqual([])
    expect(own.body.cases).toEqual([{ issueId: issue.id, caseId: `flywheel-${issue.id.slice(0, 12)}`, file: `evals/flywheel-${issue.id.slice(0, 12)}.yml`, error: null }])
    expect(await fixture.ctx.flywheelStoreIssues.read('ledger', issue.id)).toMatchObject({ status: 'converted' })
  })

  it('lists every place where a context value is the logged request\'s own, with no value in its answer or in the audit log, and takes the same value under another key', async () => {
    const fixture = await studioFlywheelFixture()
    await syncFlywheelAgent(fixture.ctx)
    await storeTurns(fixture.studio, 's1', QUESTIONS, { account: 'acct-88104', region: { code: 'north-7', tags: ['vip'] }, trial: true })
    const [issue] = await confirmedIssues(fixture.ctx, [5])
    if (issue === undefined) throw new Error('the review has no turn')
    const context = { account: 'test-account-1', region: { code: 'test-region', tags: ['plain'] }, trial: true }

    const nested = await writeCases(fixture, [caseOf(issue, { context: { ...context, region: { code: 'north-7', tags: ['plain'] } } })])
    const several = await writeCases(fixture, [caseOf(issue, { context: { ...context, account: 'acct-88104', region: { code: 'test-region', tags: ['vip'] } } })])
    const moved = await writeCases(fixture, [caseOf(issue, { context: { ...context, region: { code: 'acct-88104', tags: ['north-7'] } } })])

    expect(nested.body.cases[0]).toMatchObject({
      error: 'context.region.code is the value the logged request carried; give a test value of your own, or name the place in acknowledgedContextPaths once you know it identifies no real person',
      refusal: { code: 'logged_value', paths: ['context.region.code'] },
    })
    expect(several.body.cases[0]).toMatchObject({
      error: expect.stringContaining('context.account, context.region.tags[0] are the values the logged request carried'),
      refusal: { code: 'logged_value', paths: ['context.account', 'context.region.tags[0]'] },
    })
    expect(moved.body.cases).toMatchObject([{ issueId: issue.id, error: null }])
    expect(JSON.stringify([nested.body, several.body])).not.toMatch(/acct-88104|north-7|vip/u)
    expect(JSON.stringify(fixture.audit())).not.toMatch(/acct-88104|north-7|vip/u)
  })

  it.each([
    ['a space after it', 'acct-88104 '],
    ['a tab before it and a fullwidth space after it', '\tacct-88104\u3000'],
    ['fullwidth letters and digits', 'ａｃｃｔ-８８１０４'],
  ])('takes the logged request\'s value with %s for the same value, and makes no file', async (_form, account) => {
    const { fixture, issue, evalsDir } = await fixtureWithConfirmedIssue()

    const answer = await writeCases(fixture, [caseOf(issue, { context: { ...CONTEXT, account } })])

    expect(answer.body.cases).toMatchObject([{ caseId: null, refusal: { code: 'logged_value', paths: ['context.account'] } }])
    expect(caseFilesOf(evalsDir)).toEqual([])
  })

  it('writes a case that repeats logged values once the request names every such place, and the audit line holds the places and no value', async () => {
    const { fixture, issue, evalsDir } = await fixtureWithConfirmedIssue()
    const repeating = { context: { account: 'acct-88104', channel: 'app' } }

    const partly = await writeCases(fixture, [caseOf(issue, { ...repeating, acknowledgedContextPaths: ['context.account'] })])
    const filesAfterRefusal = caseFilesOf(evalsDir)
    const acknowledged = await writeCases(fixture, [caseOf(issue, { ...repeating, acknowledgedContextPaths: ['context.channel', 'context.account'] })])

    expect(partly.body.cases).toMatchObject([{ caseId: null, refusal: { code: 'logged_value', paths: ['context.account', 'context.channel'] } }])
    expect(filesAfterRefusal).toEqual([])
    expect(acknowledged.body.cases).toEqual([{ issueId: issue.id, caseId: `flywheel-${issue.id.slice(0, 12)}`, file: `evals/flywheel-${issue.id.slice(0, 12)}.yml`, error: null }])
    expect(readFileSync(join(evalsDir, `flywheel-${issue.id.slice(0, 12)}.yml`), 'utf8')).toContain('acct-88104')
    expect(fixture.audit().at(-1)).toMatchObject({ action: 'flywheel.case.write', issueId: issue.id, acknowledgedContextPaths: ['context.account', 'context.channel'] })
    expect(JSON.stringify(fixture.audit())).not.toMatch(/acct-88104|"app"/u)
  })

  it('records no acknowledged place for a case whose values are its own, whatever places the request names', async () => {
    const { fixture, issue } = await fixtureWithConfirmedIssue()

    const answer = await writeCases(fixture, [caseOf(issue, { acknowledgedContextPaths: ['context.account'] })])

    expect(answer.body.cases).toMatchObject([{ issueId: issue.id, error: null }])
    expect(fixture.audit().at(-1)).toMatchObject({ action: 'flywheel.case.write', issueId: issue.id })
    expect(fixture.audit().at(-1)).not.toHaveProperty('acknowledgedContextPaths')
  })

  it('removes again a file the eval runner does not load, and reports the runner\'s error with the file named inside the agent\'s directory', async () => {
    const { fixture, issue, evalsDir } = await fixtureWithConfirmedIssue()

    const answer = await writeCases(fixture, [caseOf(issue, { expect: { text: { matches: '(' } } })])

    expect(answer.body.cases).toMatchObject([{ caseId: null, file: null, error: expect.stringContaining('is not a regular expression') }])
    expect(answer.body.cases[0]?.error).toContain(`eval-runner: evals/flywheel-${issue.id.slice(0, 12)}.yml: `)
    expect(answer.body.cases[0]?.error).not.toContain(fixture.studio.root)
    expect(caseFilesOf(evalsDir)).toEqual([])
    expect(await fixture.ctx.flywheelStoreIssues.read('alpha', issue.id)).not.toHaveProperty('caseId')
  })

  it('removes again a file whose case id another file of the agent already holds', async () => {
    const { fixture, issue, evalsDir } = await fixtureWithConfirmedIssue()
    mkdirSync(evalsDir)
    writeFileSync(join(evalsDir, 'zz-earlier.yml'), `cases:\n  - id: flywheel-${issue.id.slice(0, 12)}\n    turns:\n      - message: hello\n`)

    const answer = await writeCases(fixture, [caseOf(issue)])

    expect(answer.body.cases).toMatchObject([{ caseId: null, error: expect.stringContaining('is in an earlier file too') }])
    expect(caseFilesOf(evalsDir)).toEqual(['zz-earlier.yml'])
  })

  it('writes the cases that can be written and reports each of the others, in the request\'s order', async () => {
    const fixture = await studioFlywheelFixture()
    await syncFlywheelAgent(fixture.ctx)
    await storeTurns(fixture.studio, 's1', QUESTIONS, {})
    const [first, open, second] = await confirmedIssues(fixture.ctx, [1, 2, 3], [2])
    if (first === undefined || open === undefined || second === undefined) throw new Error('the review has no three turns')
    const requested = (issue: FlywheelIssue): Record<string, unknown> => ({ issueId: issue.id, context: {}, turns: [{ message: 'hello' }], expect: EXPECT })

    const answer = await writeCases(fixture, [requested(first), requested(open), { ...requested(first), issueId: 'no-such-issue' }, requested(second)])

    expect(answer.body.cases).toMatchObject([
      { issueId: first.id, caseId: `flywheel-${first.id.slice(0, 12)}`, error: null },
      { issueId: open.id, caseId: null, error: expect.stringContaining('is open') },
      { issueId: 'no-such-issue', caseId: null, error: expect.stringContaining('has no issue') },
      { issueId: second.id, caseId: `flywheel-${second.id.slice(0, 12)}`, error: null },
    ])
    expect(caseFilesOf(join(fixture.studio.agentsDir, 'alpha', 'evals')).sort()).toEqual([`flywheel-${first.id.slice(0, 12)}.yml`, `flywheel-${second.id.slice(0, 12)}.yml`].sort())
  })

  it('takes the context keys of the model\'s draft once that draft is ready', async () => {
    const { fixture, issue } = await fixtureWithConfirmedIssue()
    await fixture.ctx.flywheelStoreCases.requestDrafts('alpha', [issue.id], 'b1', Date.now())
    await fixture.ctx.flywheelStoreCases.recordDraft(await claimDraftJob(fixture.ctx), { ...DRAFTING, draft: { ...DRAFTING.draft, contextKeys: ['account'] } }, Date.now())

    const answer = await writeCases(fixture, [caseOf(issue, { context: { account: 'test-account-1' } })])

    expect(answer.body.cases).toMatchObject([{ issueId: issue.id, error: null }])
    expect(await fixture.ctx.flywheelStoreIssues.read('alpha', issue.id)).not.toHaveProperty('caseDraft')
  })

  it('refuses the whole request when it holds no case or an expectation of an unknown kind, and refuses a viewer', async () => {
    const { fixture, issue, evalsDir } = await fixtureWithConfirmedIssue()

    const none = await writeCases(fixture, [])
    const unknownKind = await writeCases(fixture, [caseOf(issue, { expect: { judge: 'is the answer polite' } })])
    const viewer = await writeCases(fixture, [caseOf(issue)], 'viewer')

    expect([none.status, unknownKind.status, viewer.status]).toEqual([400, 400, 403])
    expect(caseFilesOf(evalsDir)).toEqual([])
  })
})
