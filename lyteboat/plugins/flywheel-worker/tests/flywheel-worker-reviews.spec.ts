/**
 * The flywheel worker's deep reviews over the real store, judge, and session
 * index: how a review's turns are judged one job each and the review ends,
 * what the judge is given, and what a missing log, a hand-picked model, a
 * failing model, the token budget, and a lost lease do to a turn.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LlmError, createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { FlywheelIssue, FlywheelJob, FlywheelJudgeModel, FlywheelReview } from '@lyteboat/contracts/flywheel'
import { textResponse } from '@lyteboat/testkit'
import { JUDGE_MODEL, judgeAnswer, workerFixture } from './flywheel-worker-fixture.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

type WorkerFixture = Awaited<ReturnType<typeof workerFixture>>
type JudgeScriptEntry = (options: GenerateOptions) => StreamChunk[]

afterEach(() => {
  vi.useRealTimers()
})

const isSkillRuleCall = (options: GenerateOptions): boolean => options.system?.includes('skill_compliance') === true
const isNextMessageCall = (options: GenerateOptions): boolean => options.system?.includes('next_turn_signal') === true

/**
 * What the judge's model answers, whichever of the judge's calls asks: a
 * turn's scoring as the fixture's, a review's skill-rule and next-message
 * calls by the output each asks for.
 * @param nextMessage - what the next-message call does in place of answering `neutral`.
 */
function judgeOf(nextMessage?: JudgeScriptEntry): JudgeScriptEntry {
  return (options) => {
    if (isSkillRuleCall(options)) return textResponse(JSON.stringify({ skill_compliance: { analysis: 'the steps follow the skill', score: 5, quotes: [] } }))
    if (isNextMessageCall(options)) return nextMessage === undefined ? textResponse(JSON.stringify({ next_turn_signal: 'neutral' })) : nextMessage(options)
    return judgeAnswer('order-status')(options)
  }
}

const judgeScript = (entry: JudgeScriptEntry = judgeOf()): JudgeScriptEntry[] => Array.from({ length: 20 }, () => entry)

/** How long a wait for several jobs in a row may take; one job fits the default second, a run of them on a loaded machine does not. */
const SEVERAL_JOBS_TIMEOUT_MS = 10_000

/** Ask the questions as the turns of session `s-1`, and wait until each has its automatic evaluation. */
async function askAndScore(fixture: WorkerFixture, questions: string[]): Promise<void> {
  for (const question of questions) await fixture.ask('s-1', question)
  await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => [job.target.kind, job.status])).toEqual(questions.map(() => ['evaluate', 'done'])) }, { timeout: SEVERAL_JOBS_TIMEOUT_MS })
}

/** Start a review of hand-picked turns of the desk agent. */
async function startReview(fixture: WorkerFixture, turns: { sessionId: string; turn: number }[], judgeModel?: FlywheelJudgeModel): Promise<string> {
  const { review } = await fixture.ctx.flywheelStoreReviews.create({
    agentId: 'desk',
    kind: 'selected',
    name: 'Picked turns',
    scope: { requestedTurns: turns.length, turnLimit: turns.length, ...judgeModel === undefined ? {} : { judgeModel } },
    createdBy: 'root',
    turns: turns.map(turn => ({ ...turn, askedAt: Date.now(), userId: 'alice' })),
  }, Date.now())
  return review.id
}

async function reviewOf(fixture: WorkerFixture, reviewId: string): Promise<FlywheelReview> {
  const reading = await fixture.ctx.flywheelStoreReviews.read('desk', reviewId)
  if (reading === undefined) throw new Error(`the store holds no review ${reviewId}`)
  return reading.review
}

/** The review's turns, by session and turn. */
async function turnsOf(fixture: WorkerFixture, reviewId: string): Promise<FlywheelIssue[]> {
  const turns = await fixture.ctx.flywheelStoreReviews.turns({ agentId: 'desk', reviewId })
  return turns.toSorted((left, right) => left.sessionId.localeCompare(right.sessionId) || left.turn - right.turn)
}

async function reviewJobs(fixture: WorkerFixture): Promise<FlywheelJob[]> {
  return (await fixture.jobs()).filter(job => job.target.kind === 'review')
}

async function whenCompleted(fixture: WorkerFixture, reviewId: string): Promise<FlywheelReview> {
  await vi.waitFor(async () => { expect((await reviewOf(fixture, reviewId)).status).toBe('completed') }, { timeout: SEVERAL_JOBS_TIMEOUT_MS })
  return reviewOf(fixture, reviewId)
}

describe('the flywheel worker\'s deep reviews', () => {
  it('judges each turn of a review as one job, reusing the turn\'s evaluation, and ends the review', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('It arrives on Wednesday.'), textResponse('Returns take five days.')], judge: judgeScript() })
    await fixture.startWorker({ model: JUDGE_MODEL })
    await askAndScore(fixture, ['When does order 17 ship?', 'And when does it arrive?', 'How long do returns take?'])

    const reviewId = await startReview(fixture, [{ sessionId: 's-1', turn: 1 }, { sessionId: 's-1', turn: 2 }, { sessionId: 's-1', turn: 3 }])
    const review = await whenCompleted(fixture, reviewId)

    expect(review.summary).toMatchObject({ turns: 3, judged: 3, errored: 0, verdicts: { good: 3, fair: 0, bad: 0, uncertain: 0 }, modelCalls: 2 })
    const turns = await turnsOf(fixture, reviewId)
    expect(turns.map(turn => [turn.turn, turn.judgeStatus, turn.verdict, turn.score, turn.review?.route, turn.review?.reusedEvaluation])).toEqual([
      [1, 'done', 'good', 4, 'quality', true],
      [2, 'done', 'good', 4, 'quality', true],
      [3, 'done', 'good', 4, 'quality', true],
    ])
    // The last turn has no next message: its review asks no model.
    expect(turns.map(turn => [turn.review?.nextTurnSignal, turn.stamp?.model])).toEqual([['neutral', 'judge/judge-1'], ['neutral', 'judge/judge-1'], ['absent', 'none']])
    expect((await reviewJobs(fixture)).map(job => [job.status, job.attempts])).toEqual([['done', 1], ['done', 1], ['done', 1]])
    expect(fixture.judgeModel.requests.filter(isNextMessageCall)).toHaveLength(2)
    expect(fixture.judgeModel.requests).toHaveLength(5)
  })

  it('gives the judge the active skill\'s own text, and stores the skill on the turn', async () => {
    const fixture = await workerFixture({ agents: [textResponse('Let me look.'), textResponse('It ships on Monday.'), textResponse('It ships on Monday.')], judge: judgeScript() })
    await fixture.startWorker({ model: JUDGE_MODEL })
    const agent = await fixture.ask('s-1', 'I have a question about an order')
    // The skill's body arrives as a message of its own, which the loop runs as turn 2; the question after it is turn 3.
    agent.followup(createUserMessage({ content: [{ type: 'text', text: '<skill_content name="order-status">BODY-ORDER</skill_content>' }], source: { kind: 'skill-invocation', name: 'order-status', form: 'instructions' } }))
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => [job.target.kind === 'evaluate' ? job.target.turn : 0, job.status])).toEqual([[1, 'done'], [3, 'done']]) })

    const reviewId = await startReview(fixture, [{ sessionId: 's-1', turn: 3 }])
    await whenCompleted(fixture, reviewId)

    const skillRuleCall = fixture.judgeModel.requests.find(isSkillRuleCall)
    const prompt = skillRuleCall?.messages[0]?.content.find(block => block.type === 'text')?.text ?? '{}'
    expect(JSON.parse(prompt)).toMatchObject({ skill: { name: 'order-status', text: 'BODY-ORDER' } })
    const [turn] = await turnsOf(fixture, reviewId)
    expect(turn).toMatchObject({ judgeStatus: 'done', skill: 'order-status', verdict: 'good' })
    expect(turn?.review?.dimensions.map(dimension => [dimension.dimension, dimension.score])).toContainEqual(['skill_compliance', 5])
  })

  it('skips a turn whose session log is gone, and the review still ends', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: judgeScript() })
    await fixture.startWorker({ model: JUDGE_MODEL })
    await askAndScore(fixture, ['When does order 17 ship?'])

    const reviewId = await startReview(fixture, [{ sessionId: 's-1', turn: 1 }, { sessionId: 's-gone', turn: 1 }])
    const review = await whenCompleted(fixture, reviewId)

    expect((await turnsOf(fixture, reviewId)).map(turn => [turn.sessionId, turn.judgeStatus])).toEqual([['s-1', 'done'], ['s-gone', 'skipped']])
    expect(review.summary).toMatchObject({ turns: 2, judged: 1, errored: 0 })
    expect((await reviewJobs(fixture)).map(job => job.status)).toEqual(['done', 'done'])
  })

  it('asks the model a person picked for the review, in place of the agent\'s judging model', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('It arrives on Wednesday.')], judge: judgeScript() })
    await fixture.startWorker({ model: JUDGE_MODEL })
    await askAndScore(fixture, ['When does order 17 ship?', 'And when does it arrive?'])

    const reviewId = await startReview(fixture, [{ sessionId: 's-1', turn: 1 }], { provider: 'judge', model: 'picked-1' })
    await whenCompleted(fixture, reviewId)

    expect(await turnsOf(fixture, reviewId)).toEqual([expect.objectContaining({ judgeStatus: 'done', stamp: expect.objectContaining({ model: 'judge/picked-1' }) })])
    expect(await fixture.ctx.flywheelStore.readEvaluation({ agentId: 'desk', sessionId: 's-1', turn: 1 })).toMatchObject({ stamp: { model: 'judge/judge-1' } })
  })

  it('leaves a turn in error, untried again, when no provider serves the model picked for the review', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('It arrives on Wednesday.')], judge: judgeScript() })
    await fixture.startWorker({ model: JUDGE_MODEL })
    await askAndScore(fixture, ['When does order 17 ship?', 'And when does it arrive?'])

    const reviewId = await startReview(fixture, [{ sessionId: 's-1', turn: 1 }], { provider: 'nowhere', model: 'picked-1' })
    const review = await whenCompleted(fixture, reviewId)

    expect(await turnsOf(fixture, reviewId)).toEqual([expect.objectContaining({ judgeStatus: 'error', judgeError: expect.objectContaining({ code: 'model_unavailable' }) })])
    expect(review.summary).toMatchObject({ turns: 1, judged: 0, errored: 1 })
    expect(await reviewJobs(fixture)).toEqual([expect.objectContaining({ status: 'failed', errorCode: 'model_unavailable', attempts: 1 })])
    expect(fixture.judgeModel.requests).toHaveLength(2)
  })

  it('leaves a turn in error and ends the review when the turn\'s job failed five times', async () => {
    const down = (): never => { throw new LlmError('upstream is down', 'SERVER', { status: 503 }) }
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('It arrives on Wednesday.')], judge: judgeScript(judgeOf(down)) })
    await fixture.startWorker({ model: JUDGE_MODEL, retryBaseMs: 1, retryMaxMs: 1 })
    await askAndScore(fixture, ['When does order 17 ship?', 'And when does it arrive?'])

    const reviewId = await startReview(fixture, [{ sessionId: 's-1', turn: 1 }])
    const review = await whenCompleted(fixture, reviewId)

    expect(await turnsOf(fixture, reviewId)).toEqual([expect.objectContaining({ judgeStatus: 'error', judgeError: expect.objectContaining({ code: 'attempts_exhausted' }) })])
    expect(review.summary).toMatchObject({ turns: 1, judged: 0, errored: 1 })
    expect(await reviewJobs(fixture)).toEqual([expect.objectContaining({ status: 'failed', errorCode: 'attempts_exhausted', attempts: 6 })])
    expect(fixture.judgeModel.requests.filter(isNextMessageCall)).toHaveLength(5)
  })

  it('leases no review turn once the day\'s token budget is used up, and the review stays running', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true, now: Date.parse('2026-03-01T10:00:00+08:00') })
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: judgeScript() })
    // One scoring uses more than 200 tokens, so after it no reservation of 100 fits under 300.
    await fixture.startWorker({ model: JUDGE_MODEL, reserveTokensPerJob: 100, reserveTokensPerReport: 100, reserveTokensPerReview: 100, reserveTokensPerDraft: 100, dailyTokenLimit: 300 })
    await askAndScore(fixture, ['When does order 17 ship?'])

    const reviewId = await startReview(fixture, [{ sessionId: 's-1', turn: 1 }])
    await fixture.scanCompletedAfter(Date.now())

    expect((await fixture.agentState()).usedTokensToday).toBeGreaterThan(200)
    expect(await reviewJobs(fixture)).toEqual([expect.objectContaining({ status: 'queued', attempts: 0 })])
    expect((await reviewOf(fixture, reviewId)).status).toBe('running')
    expect((await turnsOf(fixture, reviewId)).map(turn => turn.judgeStatus)).toEqual(['pending'])
  })

  it('aborts the review\'s model call and writes nothing when a later lease owns the turn\'s job', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('It arrives on Wednesday.')], judge: [judgeAnswer('order-status'), judgeAnswer('order-status'), 'hang'] })
    await fixture.startWorker({ model: JUDGE_MODEL, leaseMs: 150 })
    await askAndScore(fixture, ['When does order 17 ship?', 'And when does it arrive?'])
    const reviewId = await startReview(fixture, [{ sessionId: 's-1', turn: 1 }])
    await vi.waitFor(() => { expect(fixture.judgeModel.requests).toHaveLength(3) })

    // Another process, by whose clock the first lease has lapsed.
    const later = await fixture.ctx.flywheelStoreJobs.claim({ workerId: 'another-process', now: Date.now() + HOUR, leaseMs: DAY, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 1_000_000, kinds: ['review'] })

    expect(later?.job.attempts).toBe(2)
    await vi.waitFor(() => { expect(fixture.judgeModel.requests[2]?.signal?.aborted).toBe(true) })
    await fixture.scanCompletedAfter(Date.now())
    expect(await reviewJobs(fixture)).toEqual([expect.objectContaining({ status: 'running', attempts: 2 })])
    expect((await turnsOf(fixture, reviewId)).map(turn => turn.judgeStatus)).toEqual(['pending'])
    expect((await reviewOf(fixture, reviewId)).status).toBe('running')
  })
})
