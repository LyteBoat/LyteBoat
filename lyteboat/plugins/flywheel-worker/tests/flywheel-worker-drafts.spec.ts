/**
 * The flywheel worker's eval case drafts over the real store, judge, session
 * index, and agent inspector: a queued draft is written on the issue from
 * what the model answers, and a draft that cannot be written leaves the
 * issue its job's last error code.
 */
import { describe, expect, it, vi } from 'vitest'
import { LlmError, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { FLYWHEEL_CASE_DRAFT_PROMPT_VERSION, FLYWHEEL_RUBRIC_VERSION } from '@lyteboat/contracts/flywheel'
import type { FlywheelCaseDraftState, FlywheelIssue, FlywheelJob, FlywheelReviewJudging } from '@lyteboat/contracts/flywheel'
import { textResponse } from '@lyteboat/testkit'
import { JUDGE_MODEL, judgeAnswer, workerFixture } from './flywheel-worker-fixture.ts'

type Fixture = Awaited<ReturnType<typeof workerFixture>>

const MINUTE = 60_000

const JUDGING: FlywheelReviewJudging = {
  review: {
    route: 'quality', verdict: 'bad', score: 2,
    dimensions: [{ dimension: 'task_resolution', score: 2, rationale: 'The arrival day is not the one the carrier gave.', evidence: ['It arrives on Wednesday.'] }],
    failureCategory: 'answer_quality', summary: 'The agent named the wrong arrival day.', nextTurnSignal: 'absent', reusedEvaluation: false,
  },
  stamp: { model: 'none', rubricVersion: '1', promptVersion: '1' },
  modelCalls: 0,
  usedTokens: 0,
  rawOutputs: [],
}

const DRAFT = {
  turns: [{ message: 'When does order 17 ship?' }, { message: 'And when does it arrive?' }],
  expect: { skill: 'order-status', outcome: 'completed', text: { includes: ['Thursday'] } },
}

/** What the judge's model reads in one request: the user message's JSON. */
function promptOf(options: GenerateOptions): Record<string, unknown> {
  const text = options.messages[0]?.content.find(block => block.type === 'text')?.text ?? ''
  return JSON.parse(text) as Record<string, unknown>
}

/** Whether a request of the judge's model belongs to an eval case draft: its first call names the issue, its repair call the names an expectation may use. */
function isDraftRequest(options: GenerateOptions): boolean {
  const prompt = promptOf(options)
  return prompt.issue !== undefined || prompt.tool_names !== undefined
}

/**
 * A judge model that scores every turn it is asked to score, and answers an
 * eval case draft's calls with `draftAnswer`.
 * @param draftAnswer - what the nth draft call (from 1) answers.
 */
function judgeScript(draftAnswer: (call: number) => StreamChunk[]): ((options: GenerateOptions) => StreamChunk[])[] {
  let draftCalls = 0
  const answer = (options: GenerateOptions): StreamChunk[] => {
    if (!isDraftRequest(options)) return judgeAnswer('order-status')(options)
    draftCalls += 1
    return draftAnswer(draftCalls)
  }
  return Array.from({ length: 12 }, () => answer)
}

/**
 * Make one turn of the desk agent a confirmed issue with its model draft
 * asked for, as a review, a person, and the Studio leave it, before any
 * worker runs.
 */
async function issueAwaitingDraft(fixture: Fixture, sessionId: string, turn: number): Promise<FlywheelIssue> {
  const { ctx } = fixture
  const now = Date.now()
  await ctx.flywheelStoreAgents.sync({ agentId: 'desk', skills: [], now })
  const created = await ctx.flywheelStoreReviews.create({
    agentId: 'desk', kind: 'selected', name: 'Picked turns', scope: { requestedTurns: 1, turnLimit: 1 }, createdBy: 'root',
    turns: [{ sessionId, turn, askedAt: now, userId: 'alice' }],
  }, now)
  const claim = await ctx.flywheelStoreJobs.claim({ workerId: 'reviewer', now, leaseMs: MINUTE, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 1_000_000, kinds: ['review'] })
  if (claim === undefined) throw new Error('no review job is queued')
  await ctx.flywheelStoreReviews.recordTurn(claim, { kind: 'judged', judging: JUDGING }, now)
  const [issue] = created.turns
  if (issue === undefined) throw new Error('the review has no turn')
  await ctx.flywheelStoreIssues.confirm({ agentId: 'desk', issueId: issue.id, state: 'confirmed', actor: 'root' }, now)
  expect(await ctx.flywheelStoreCases.requestDrafts('desk', [issue.id], 'batch-1', now)).toBe(1)
  return issue
}

/** Ask the desk agent the questions, one turn each from 1, and wait until the session's log holds the last turn's end. */
async function storedTurns(fixture: Fixture, sessionId: string, questions: string[]): Promise<void> {
  for (const question of questions) await fixture.ask(sessionId, question)
  await vi.waitFor(async () => {
    expect(await fixture.ctx.sessionIndex.turnMaterial({ agentId: 'desk', sessionId, turn: questions.length }, { prior: 0, nextQuestion: false })).toBeDefined()
  })
}

async function draftStateOf(fixture: Fixture, issue: FlywheelIssue): Promise<FlywheelCaseDraftState | undefined> {
  return (await fixture.ctx.flywheelStoreIssues.read('desk', issue.id))?.caseDraft
}

async function draftJobOf(fixture: Fixture): Promise<FlywheelJob | undefined> {
  return (await fixture.jobs()).find(job => job.target.kind === 'draft')
}

describe('the flywheel worker\'s eval case drafts', () => {
  it('writes a queued draft on its issue from what the model answers, read back ready with the stamp of what made it', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('It arrives on Wednesday.')], judge: judgeScript(() => textResponse(JSON.stringify(DRAFT))) }, ['desk'])
    await storedTurns(fixture, 's-1', ['When does order 17 ship?', 'And when does it arrive?'])
    const issue = await issueAwaitingDraft(fixture, 's-1', 2)

    await fixture.startWorker({ model: JUDGE_MODEL })

    await vi.waitFor(async () => { expect((await draftStateOf(fixture, issue))?.status).toBe('ready') })
    expect(await draftStateOf(fixture, issue)).toEqual({
      status: 'ready',
      draft: { contextKeys: [], turns: DRAFT.turns, expect: DRAFT.expect, writtenByModel: true },
      stamp: { model: 'judge/judge-1', rubricVersion: FLYWHEEL_RUBRIC_VERSION, promptVersion: FLYWHEEL_CASE_DRAFT_PROMPT_VERSION },
    })
    expect(await draftJobOf(fixture)).toMatchObject({ status: 'done', attempts: 1, target: { kind: 'draft', agentId: 'desk', reviewId: issue.reviewId, sessionId: 's-1', turn: 2 } })
    expect(await fixture.ctx.flywheelStoreIssues.read('desk', issue.id)).toMatchObject({ status: 'confirmed' })
  })

  it('has the draft written by the agent\'s judging model from the issue, the turn with the question before it, and the agent\'s skill names', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('It arrives on Wednesday.')], judge: judgeScript(() => textResponse(JSON.stringify(DRAFT))) }, ['desk'])
    await storedTurns(fixture, 's-1', ['When does order 17 ship?', 'And when does it arrive?'])
    const issue = await issueAwaitingDraft(fixture, 's-1', 2)

    await fixture.startWorker({ model: JUDGE_MODEL })
    await vi.waitFor(async () => { expect((await draftStateOf(fixture, issue))?.status).toBe('ready') })

    const drafting = fixture.judgeModel.requests.filter(isDraftRequest)
    expect(drafting).toHaveLength(1)
    expect(drafting[0]).toMatchObject({ provider: 'judge', model: 'judge-1' })
    expect(promptOf(drafting[0] as GenerateOptions)).toMatchObject({
      issue: { verdict: 'bad', failure_category: 'answer_quality', summary: 'The agent named the wrong arrival day.' },
      prior: [{ turn: 1, question: 'When does order 17 ship?', answer: 'It ships on Monday.' }],
      skills: ['order-status', 'returns-help'],
      context_keys: [],
    })
  })

  it('leaves the issue a failed draft with the code when the model\'s output is still refused after its repair', async () => {
    const unknownSkill = JSON.stringify({ ...DRAFT, expect: { skill: 'parcel-insurance' } })
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: judgeScript(() => textResponse(unknownSkill)) }, ['desk'])
    await storedTurns(fixture, 's-1', ['When does order 17 ship?'])
    const issue = await issueAwaitingDraft(fixture, 's-1', 1)

    await fixture.startWorker({ model: JUDGE_MODEL })

    await vi.waitFor(async () => { expect(await draftStateOf(fixture, issue)).toEqual({ status: 'failed', errorCode: 'invalid_output' }) })
    expect(await draftJobOf(fixture)).toMatchObject({ status: 'failed', attempts: 1, errorCode: 'invalid_output' })
    expect(fixture.judgeModel.requests.filter(isDraftRequest)).toHaveLength(2)
  })

  it('tries a draft again after the model was out of quota, and writes it then', async () => {
    const answers = (call: number): StreamChunk[] => {
      if (call === 1) throw new LlmError('too many requests', 'RATE_LIMIT', { status: 429 })
      return textResponse(JSON.stringify(DRAFT))
    }
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('It arrives on Wednesday.')], judge: judgeScript(answers) }, ['desk'])
    await storedTurns(fixture, 's-1', ['When does order 17 ship?', 'And when does it arrive?'])
    const issue = await issueAwaitingDraft(fixture, 's-1', 2)

    await fixture.startWorker({ model: JUDGE_MODEL, retryBaseMs: 10, retryMaxMs: 10 })

    await vi.waitFor(async () => { expect((await draftStateOf(fixture, issue))?.status).toBe('ready') })
    expect(await draftJobOf(fixture)).toMatchObject({ status: 'done', attempts: 2 })
  })

  it('fails the draft of an issue whose session log is gone, without asking the model', async () => {
    const fixture = await workerFixture({ judge: judgeScript(() => textResponse(JSON.stringify(DRAFT))) }, ['desk'])
    const issue = await issueAwaitingDraft(fixture, 'never-stored', 1)

    await fixture.startWorker({ model: JUDGE_MODEL })

    await vi.waitFor(async () => { expect(await draftStateOf(fixture, issue)).toEqual({ status: 'failed', errorCode: 'session_missing' }) })
    expect(await draftJobOf(fixture)).toMatchObject({ status: 'failed', errorCode: 'session_missing' })
    expect(fixture.judgeModel.requests.filter(isDraftRequest)).toEqual([])
  })

  it('asks the model nothing for an issue whose case a person wrote while the draft waited', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: judgeScript(() => textResponse(JSON.stringify(DRAFT))) }, ['desk'])
    await storedTurns(fixture, 's-1', ['When does order 17 ship?'])
    const issue = await issueAwaitingDraft(fixture, 's-1', 1)
    await fixture.ctx.flywheelStoreCases.link('desk', issue.id, 'flywheel-written', Date.now())

    await fixture.startWorker({ model: JUDGE_MODEL })

    await vi.waitFor(async () => { expect(await draftJobOf(fixture)).toMatchObject({ status: 'failed', errorCode: 'case_written' }) })
    expect(await fixture.ctx.flywheelStoreIssues.read('desk', issue.id)).toMatchObject({ status: 'converted', caseId: 'flywheel-written' })
    expect(await draftStateOf(fixture, issue)).toBeUndefined()
    expect(fixture.judgeModel.requests.filter(isDraftRequest)).toEqual([])
  })

  it.each([['rejected', 'dismissed'], ['pending', 'open']] as const)('asks the model nothing for an issue a person decided as %s while the draft waited, and leaves its draft failed', async (state, status) => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: judgeScript(() => textResponse(JSON.stringify(DRAFT))) }, ['desk'])
    await storedTurns(fixture, 's-1', ['When does order 17 ship?'])
    const issue = await issueAwaitingDraft(fixture, 's-1', 1)
    await fixture.ctx.flywheelStoreIssues.confirm({ agentId: 'desk', issueId: issue.id, state, actor: 'root' }, Date.now())

    await fixture.startWorker({ model: JUDGE_MODEL })

    await vi.waitFor(async () => { expect(await draftJobOf(fixture)).toMatchObject({ status: 'failed', errorCode: 'status_not_allowed' }) })
    expect(await fixture.ctx.flywheelStoreIssues.read('desk', issue.id)).toMatchObject({ status })
    expect(await draftStateOf(fixture, issue)).toEqual({ status: 'failed', errorCode: 'status_not_allowed' })
    expect(fixture.judgeModel.requests.filter(isDraftRequest)).toEqual([])
  })
})
