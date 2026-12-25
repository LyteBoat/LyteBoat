/**
 * The flywheel worker over the real store, judge, session index, and turn
 * metrics: which ended turns it queues, how a scoring job runs to an
 * evaluation, what it does when the turn's log, the model, the lease, or the
 * token budget fails it, which agents it scores, how it stops and starts
 * again, when it gives a waiting job up, and when it purges.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { FLYWHEEL_GENERAL_CAPABILITY } from '@lyteboat/contracts/flywheel'
import FlywheelWorkerService, { type FlywheelWorkerConfig } from '@lyteboat/flywheel-worker'
import { textResponse } from '@lyteboat/testkit'
import { JUDGE_MODEL, judgeAnswer, workerFixture } from './flywheel-worker-fixture.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** A clock a test can move: it runs on from wherever it is set, and timers stay real. */
function useMovableClock(now: number): void {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true, now })
}

/** What the host logs at one level from now on, in order. */
function loggedAt(fixture: Awaited<ReturnType<typeof workerFixture>>, level: 'warn' | 'debug'): string[] {
  const messages: string[] = []
  vi.spyOn(fixture.ctx.logger, level).mockImplementation((message: unknown) => { messages.push(String(message)) })
  return messages
}

describe('the flywheel worker', () => {
  it('queues one job per answered turn and stores one evaluation for each', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('It arrives on Wednesday.'), textResponse('Returns take five days.')], judge: [judgeAnswer('order-status'), judgeAnswer('order-status'), judgeAnswer('order-status')] })
    await fixture.startWorker({ model: JUDGE_MODEL, questionExcerptChars: 12 })

    await fixture.ask('s-1', 'When does order 17 ship?')
    await fixture.ask('s-1', 'And when does it arrive?')
    await fixture.ask('s-2', 'How long do returns take?')

    await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => job.status)).toEqual(['done', 'done', 'done']) })
    expect((await fixture.jobs()).map(job => job.target)).toEqual([
      { kind: 'evaluate', agentId: 'desk', sessionId: 's-1', turn: 1 },
      { kind: 'evaluate', agentId: 'desk', sessionId: 's-1', turn: 2 },
      { kind: 'evaluate', agentId: 'desk', sessionId: 's-2', turn: 1 },
    ])
    const { evaluations, total } = await fixture.ctx.flywheelStore.listEvaluations({ agentId: 'desk', limit: 10, withEvidence: true })
    expect(total).toBe(3)
    const followUp = evaluations.find(evaluation => evaluation.sessionId === 's-1' && evaluation.turn === 2)
    expect(followUp).toMatchObject({
      userId: 'alice', outcome: 'completed', firstTurn: false, boundary: 'in_scope', verdict: 'good', score: 4, capabilityId: 'order-status', revision: 1,
      stamp: { model: 'judge/judge-1' },
      evidence: { questionExcerpt: 'And when doe' },
    })
    expect(evaluations.filter(evaluation => evaluation.firstTurn).map(evaluation => evaluation.sessionId).sort()).toEqual(['s-1', 's-2'])
    expect(fixture.judgeModel.requests).toHaveLength(3)
  })

  it('queues nothing new when a later scan reads the same turns again', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: [judgeAnswer('order-status')] })
    await fixture.startWorker({ model: JUDGE_MODEL })
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => job.status)).toEqual(['done']) })

    await fixture.scannedAfterMetrics(1)
    await fixture.scannedAfterMetrics(1)

    expect((await fixture.jobs()).map(job => [job.status, job.attempts])).toEqual([['done', 1]])
    expect(fixture.judgeModel.requests).toHaveLength(1)
  })

  it('tells the store each agent\'s skills as built capabilities, with the general answer beside them', async () => {
    const fixture = await workerFixture({}, ['desk'])

    await fixture.startWorker({ model: JUDGE_MODEL })

    expect(await fixture.ctx.flywheelStoreAgents.capabilities('desk')).toEqual([
      { agentId: 'desk', capabilityId: 'order-status', kind: 'built', skill: 'order-status', name: 'order-status', description: 'say where an order is', enabled: true },
      { agentId: 'desk', capabilityId: 'returns-help', kind: 'built', skill: 'returns-help', name: 'returns-help', description: 'explain how to return an item', enabled: true },
      { agentId: 'desk', kind: 'built', ...FLYWHEEL_GENERAL_CAPABILITY, enabled: true },
    ])
  })

  it('tells the store the general answer as the only capability of an agent without skills', async () => {
    const fixture = await workerFixture({}, ['depot'])

    await fixture.startWorker()

    expect(await fixture.ctx.flywheelStoreAgents.capabilities('depot')).toEqual([{ agentId: 'depot', kind: 'built', ...FLYWHEEL_GENERAL_CAPABILITY, enabled: true }])
  })

  it('scores a turn no skill answered under the general answer', async () => {
    const fixture = await workerFixture({ agents: [textResponse('Aisle four.')], judge: [judgeAnswer(FLYWHEEL_GENERAL_CAPABILITY.name)] }, ['depot'])
    await fixture.startWorker()

    await fixture.ask('s-depot', 'Where is the pallet?', { agentId: 'depot' })

    await vi.waitFor(async () => { expect((await fixture.jobs('depot')).map(job => job.status)).toEqual(['done']) })
    expect(await fixture.ctx.flywheelStore.readEvaluation({ agentId: 'depot', sessionId: 's-depot', turn: 1 })).toMatchObject({ verdict: 'good', capabilityId: FLYWHEEL_GENERAL_CAPABILITY.capabilityId })
  })

  it('tells the store of an agent the catalog gains on a reload, and again when its build changes', async () => {
    const fixture = await workerFixture({})
    await fixture.startWorker()
    const annexDir = join(fixture.addedAgentsDir, 'annex')
    mkdirSync(annexDir)
    writeFileSync(join(annexDir, 'agent.cordis.yml'), '[]\n')
    writeFileSync(join(annexDir, 'agent.yml'), 'version: "0.1.0"\n')

    await fixture.ctx.agentCatalog.reload()
    await vi.waitFor(async () => { expect((await fixture.agentState('annex')).blockedReason).toContain('no judging model') })
    writeFileSync(join(annexDir, 'agent.yml'), 'version: "0.2.0"\nmodel:\n  provider: judge\n  model: judge-annex\n')
    await fixture.ctx.agentCatalog.reload()

    await vi.waitFor(async () => { expect((await fixture.agentState('annex')).blockedReason).toBeUndefined() })
    expect(fixture.ctx.flywheelWorker.served()).toContainEqual({ agentId: 'annex', model: { provider: 'judge', model: 'judge-annex' } })
  })

  it('queues neither a turn the user cancelled nor an operator\'s turn', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('A test answer.'), 'hang'], judge: [judgeAnswer('order-status')] })
    await fixture.startWorker({ model: JUDGE_MODEL })

    await fixture.ask('s-user', 'When does order 17 ship?')
    await fixture.ask('s-operator', 'A test from the chat dock', { owner: { kind: 'operator', id: 'olga' } })
    await fixture.askAndCancel('s-cancelled', 'Never mind')
    await fixture.scannedAfterMetrics(3)

    expect((await fixture.jobs()).map(job => job.target)).toEqual([{ kind: 'evaluate', agentId: 'desk', sessionId: 's-user', turn: 1 }])
  })

  it('puts a job back without counting an attempt while the session log does not hold its turn yet', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('It arrives on Wednesday.')], judge: [judgeAnswer('order-status'), judgeAnswer('order-status')] })
    await fixture.startWorker({ model: JUDGE_MODEL, materialRetryMs: 150 })
    await fixture.ask('s-late', 'When does order 17 ship?')
    const secondTurn = (job: { target: { kind: string; turn?: number } }): boolean => job.target.kind === 'evaluate' && job.target.turn === 2

    fixture.recordMetric('s-late', 2)
    await vi.waitFor(async () => { expect((await fixture.jobs()).filter(secondTurn)).toEqual([expect.objectContaining({ status: 'queued', errorCode: 'material_pending', attempts: 0 })]) })
    await fixture.ask('s-late', 'And when does it arrive?')

    await vi.waitFor(async () => { expect((await fixture.jobs()).filter(secondTurn)).toEqual([expect.objectContaining({ status: 'done', attempts: 1 })]) })
    expect(await fixture.ctx.flywheelStore.readEvaluation({ agentId: 'desk', sessionId: 's-late', turn: 2 })).toMatchObject({ firstTurn: false })
    // The first turn's job can have waited for its own turn as well, and then ends after the second's.
    await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => job.status)).toEqual(['done', 'done']) })
    expect(fixture.judgeModel.requests).toHaveLength(2)
  })

  it('fails a job whose turn never reaches the session log once it has waited long enough', async () => {
    const fixture = await workerFixture({})
    await fixture.startWorker({ model: JUDGE_MODEL, materialGiveUpMs: 80 })

    fixture.recordMetric('s-lost', 1)

    await vi.waitFor(async () => { expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'failed', errorCode: 'material_missing' })]) })
    expect(fixture.judgeModel.requests).toHaveLength(0)
  })

  it('puts a job back with a doubling wait, counted, when the model fails in a way worth retrying', async () => {
    useMovableClock(Date.now())
    const down = (): never => { throw new LlmError('upstream is down', 'SERVER', { status: 503 }) }
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: [down, down, down, judgeAnswer('order-status')] })
    await fixture.startWorker({ model: JUDGE_MODEL, retryBaseMs: 10 * MINUTE, retryMaxMs: 30 * MINUTE })
    await fixture.ask('s-1', 'When does order 17 ship?')
    const waits: number[] = []

    for (const attempts of [1, 2, 3]) {
      await vi.waitFor(async () => { expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'queued', errorCode: 'provider_error', attempts })]) })
      const [job] = await fixture.jobs()
      waits.push((job?.runAfter ?? 0) - Date.now())
      vi.setSystemTime((job?.runAfter ?? 0) + 1)
    }

    await vi.waitFor(async () => { expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'done', attempts: 4 })]) })
    const [first = 0, second = 0, third = 0] = waits
    expect(first).toBeGreaterThan(9 * MINUTE)
    expect(first).toBeLessThanOrEqual(10 * MINUTE)
    expect(second).toBeGreaterThan(19 * MINUTE)
    expect(second).toBeLessThanOrEqual(20 * MINUTE)
    expect(third).toBeGreaterThan(29 * MINUTE)
    expect(third).toBeLessThanOrEqual(30 * MINUTE)
  })

  it('fails a job with the judge\'s code when the model fails in a way not worth retrying', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: [textResponse('not a JSON object'), textResponse('still not one')] })
    await fixture.startWorker({ model: JUDGE_MODEL })

    await fixture.ask('s-1', 'When does order 17 ship?')

    await vi.waitFor(async () => { expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'failed', errorCode: 'invalid_output', attempts: 1 })]) })
    expect((await fixture.jobs())[0]?.usedTokens).toBeGreaterThan(0)
    expect(await fixture.ctx.flywheelStore.readEvaluation({ agentId: 'desk', sessionId: 's-1', turn: 1 })).toBeUndefined()
  })

  it('fails a job that was leased more often than the attempt limit allows', async () => {
    const down = (): never => { throw new LlmError('upstream is down', 'SERVER', { status: 503 }) }
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: [down] })
    await fixture.startWorker({ model: JUDGE_MODEL, maxAttempts: 1, retryBaseMs: 1 })

    await fixture.ask('s-1', 'When does order 17 ship?')

    await vi.waitFor(async () => { expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'failed', errorCode: 'attempts_exhausted', attempts: 2 })]) })
    expect(fixture.judgeModel.requests).toHaveLength(1)
  })

  it('fails a job with profile_invalid when the agent\'s diagnosis file does not pass its schema', async () => {
    const fixture = await workerFixture({ agents: [textResponse('Aisle four.')] })
    const annexDir = join(fixture.addedAgentsDir, 'annex')
    mkdirSync(annexDir)
    writeFileSync(join(annexDir, 'agent.cordis.yml'), '[]\n')
    writeFileSync(join(annexDir, 'diagnosis.yml'), 'intakeScop: a misspelt key\n')
    await fixture.ctx.agentCatalog.reload()
    await fixture.startWorker({ model: JUDGE_MODEL })

    await fixture.ask('s-annex', 'Where is the pallet?', { agentId: 'annex' })

    await vi.waitFor(async () => { expect(await fixture.jobs('annex')).toEqual([expect.objectContaining({ status: 'failed', errorCode: 'profile_invalid' })]) })
    expect(fixture.judgeModel.requests).toHaveLength(0)
  })

  it('leaves a deep-review job queued and untouched, since it leases only the kind it runs', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: [judgeAnswer()] })
    await fixture.startWorker({ model: JUDGE_MODEL })
    await fixture.ctx.flywheelStoreJobs.enqueue([{ kind: 'review', agentId: 'desk', sessionId: 's-1', turn: 1, reviewId: 'review-1' }], Date.now())

    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect((await fixture.jobs()).filter(job => job.target.kind === 'evaluate').map(job => job.status)).toEqual(['done']) })

    expect((await fixture.jobs()).filter(job => job.target.kind === 'review')).toEqual([expect.objectContaining({ status: 'queued', attempts: 0 })])
  })

  it('judges an agent with the model it declares, and leaves an agent without one blocked with its jobs queued', async () => {
    const fixture = await workerFixture({ agents: [textResponse('Aisle four.'), textResponse('It ships on Monday.')], judge: [judgeAnswer()] })
    await fixture.startWorker()

    await fixture.ask('s-depot', 'Where is the pallet?', { agentId: 'depot' })
    await fixture.ask('s-desk', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect((await fixture.jobs('depot')).map(job => job.status)).toEqual(['done']) })
    await fixture.scannedAfterMetrics(1)
    await fixture.scannedAfterMetrics(1)

    expect(fixture.ctx.flywheelWorker.served()).toEqual([
      { agentId: 'depot', model: { provider: 'judge', model: 'judge-declared' } },
      { agentId: 'desk', blockedReason: expect.stringContaining('no judging model') },
    ])
    expect((await fixture.agentState('desk')).blockedReason).toContain('no judging model')
    expect((await fixture.agentState('depot')).blockedReason).toBeUndefined()
    expect(await fixture.jobs('desk')).toEqual([expect.objectContaining({ status: 'queued', attempts: 0 })])
    expect(await fixture.ctx.flywheelStore.readEvaluation({ agentId: 'depot', sessionId: 's-depot', turn: 1 })).toMatchObject({ stamp: { model: 'judge/judge-declared' } })
    expect(fixture.judgeModel.requests).toHaveLength(1)
  })

  it('aborts the model call and writes nothing when a later lease owns its job', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: ['hang'] })
    await fixture.startWorker({ model: JUDGE_MODEL, leaseMs: 150 })
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(() => { expect(fixture.judgeModel.requests).toHaveLength(1) })

    // Another process, by whose clock the first lease has lapsed.
    const later = await fixture.ctx.flywheelStoreJobs.claim({ workerId: 'another-process', now: Date.now() + HOUR, leaseMs: DAY, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 1_000_000 })

    expect(later?.job.attempts).toBe(2)
    await vi.waitFor(() => { expect(fixture.judgeModel.requests[0]?.signal?.aborted).toBe(true) })
    await fixture.scannedAfterMetrics(1)
    expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'running', attempts: 2 })])
    expect(await fixture.ctx.flywheelStore.readEvaluation({ agentId: 'desk', sessionId: 's-1', turn: 1 })).toBeUndefined()
  })

  it('counts the tokens of the model calls an attempt finished when a later lease takes its job', async () => {
    const rejectedOutput = 'not a JSON object'
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: [textResponse(rejectedOutput), 'hang'] })
    await fixture.startWorker({ model: JUDGE_MODEL, leaseMs: 150 })
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(() => { expect(fixture.judgeModel.requests).toHaveLength(2) })

    // Another process, by whose clock the first lease has lapsed.
    await fixture.ctx.flywheelStoreJobs.claim({ workerId: 'another-process', now: Date.now() + HOUR, leaseMs: DAY, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 1_000_000 })

    // The scripted model reports 10 input tokens and one output token per character.
    const firstCallTokens = 10 + rejectedOutput.length
    await vi.waitFor(async () => { expect((await fixture.agentState()).usedTokensToday).toBe(firstCallTokens) })
    expect(fixture.judgeModel.requests[1]?.signal?.aborted).toBe(true)
    expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'running', attempts: 2, usedTokens: firstCallTokens })])
  })

  it('reports no lost lease when a renewal is answered after the job\'s evaluation was stored', async () => {
    let unlockDatabase = (): void => {}
    // The database is locked from the moment the judge answers: the evaluation's write waits, and a renewal queues behind it.
    const fixture = await workerFixture({
      agents: [textResponse('It ships on Monday.')],
      judge: [(options) => {
        unlockDatabase = fixture.lockDatabase()
        return judgeAnswer('order-status')(options)
      }],
    })
    await fixture.startWorker({ model: JUDGE_MODEL, leaseMs: 300 })
    const warnings = loggedAt(fixture, 'warn')
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(() => { expect(fixture.judgeModel.requests).toHaveLength(1) })
    await new Promise(resolve => setTimeout(resolve, 250))

    unlockDatabase()

    await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => job.status)).toEqual(['done']) })
    await fixture.scannedAfterMetrics(1)
    expect(warnings.filter(warning => warning.includes('lease'))).toEqual([])
  })

  it('warns of a judge failure with its job, agent, and code, and keeps the failure\'s message for the debug log', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: [() => { throw new LlmError('upstream quoted the answer: It ships on Monday.', 'SERVER', { status: 503 }) }] })
    await fixture.startWorker({ model: JUDGE_MODEL })
    const warnings = loggedAt(fixture, 'warn')
    const debugLines = loggedAt(fixture, 'debug')

    await fixture.ask('s-1', 'When does order 17 ship?')

    await vi.waitFor(async () => { expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'queued', errorCode: 'provider_error', attempts: 1 })]) })
    const [job] = await fixture.jobs()
    const judgeWarnings = warnings.filter(warning => warning.includes('the judge failed'))
    expect(judgeWarnings).toEqual([expect.stringContaining(`job ${job?.id ?? ''} of agent desk`)])
    expect(judgeWarnings[0]).toContain('provider_error')
    expect(warnings.filter(warning => warning.includes('upstream quoted'))).toEqual([])
    expect(debugLines.filter(line => line.includes('upstream quoted'))).toHaveLength(1)
  })

  it('aborts its running model call, stops scanning, and ends its heartbeat when it is disposed, leaving the job to its lease', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('Returns take five days.')], judge: ['hang'] })
    const stopWorker = await fixture.startWorker({ model: JUDGE_MODEL })
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(() => { expect(fixture.judgeModel.requests).toHaveLength(1) })

    await stopWorker()

    expect(fixture.judgeModel.requests[0]?.signal?.aborted).toBe(true)
    const stopped = await fixture.agentState()
    expect(stopped).not.toHaveProperty('heartbeatAt')
    expect(stopped).not.toHaveProperty('workerId')
    await fixture.ask('s-2', 'How long do returns take?')
    await vi.waitFor(async () => { expect(await fixture.ctx.turnMetricsReader.records(Date.now() - DAY, Date.now(), 'desk')).toHaveLength(2) })
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(await fixture.agentState()).toEqual(stopped)
    expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'running', attempts: 1, target: expect.objectContaining({ sessionId: 's-1' }) })])
    expect(await fixture.ctx.flywheelStore.readEvaluation({ agentId: 'desk', sessionId: 's-1', turn: 1 })).toBeUndefined()
  })

  it('scores every turn that ended while it was stopped for longer than the lookback', async () => {
    useMovableClock(Date.parse('2026-03-01T10:00:00+08:00'))
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('Returns take five days.')], judge: [judgeAnswer('order-status'), judgeAnswer('returns-help')] })
    const stopWorker = await fixture.startWorker({ model: JUDGE_MODEL })
    await stopWorker()
    await fixture.ask('s-early', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect(await fixture.ctx.turnMetricsReader.records(Date.now() - DAY, Date.now(), 'desk')).toHaveLength(1) })
    // Three days pass; the lookback is one.
    vi.setSystemTime(Date.parse('2026-03-04T10:00:00+08:00'))
    await fixture.ask('s-late', 'How long do returns take?')

    await fixture.startWorker({ model: JUDGE_MODEL })

    await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => [job.target.kind === 'evaluate' ? job.target.sessionId : '', job.status])).toEqual([['s-early', 'done'], ['s-late', 'done']]) })
    expect((await fixture.ctx.flywheelStore.listEvaluations({ agentId: 'desk', limit: 10 })).total).toBe(2)
  })

  it('stores one evaluation for a job it was stopped in the middle of, once the next worker takes the job after its lease lapsed', async () => {
    useMovableClock(Date.parse('2026-03-01T10:00:00+08:00'))
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: ['hang', judgeAnswer('order-status')] })
    const stopWorker = await fixture.startWorker({ model: JUDGE_MODEL, leaseMs: 10 * MINUTE })
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(() => { expect(fixture.judgeModel.requests).toHaveLength(1) })
    await stopWorker()

    await fixture.startWorker({ model: JUDGE_MODEL, leaseMs: 10 * MINUTE })
    await fixture.scanCompletedAfter(Date.now())
    const whileLeased = await fixture.jobs()
    vi.setSystemTime(Date.now() + 11 * MINUTE)

    await vi.waitFor(async () => { expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'done', attempts: 2 })]) })
    expect(whileLeased).toEqual([expect.objectContaining({ status: 'running', attempts: 1 })])
    const { evaluations, total } = await fixture.ctx.flywheelStore.listEvaluations({ agentId: 'desk', limit: 10 })
    expect(total).toBe(1)
    expect(evaluations[0]).toMatchObject({ sessionId: 's-1', turn: 1, revision: 1 })
    expect(fixture.judgeModel.requests).toHaveLength(2)
  })

  it('calls no model once the day\'s token budget is used up, and scores on the next day', async () => {
    useMovableClock(Date.parse('2026-03-01T10:00:00+08:00'))
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('Returns take five days.')], judge: [judgeAnswer('order-status'), judgeAnswer('returns-help')] })
    // One judging uses more than 200 tokens, so after the first no reservation of 100 fits under 300.
    await fixture.startWorker({ model: JUDGE_MODEL, reserveTokensPerJob: 100, reserveTokensPerReport: 100, dailyTokenLimit: 300 })
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => job.status)).toEqual(['done']) })

    await fixture.ask('s-2', 'How long do returns take?')
    await vi.waitFor(async () => { expect(await fixture.jobs()).toHaveLength(2) })
    await fixture.scanCompletedAfter(Date.now())

    expect((await fixture.agentState()).usedTokensToday).toBeGreaterThan(200)
    expect((await fixture.jobs()).map(job => [job.status, job.attempts])).toEqual([['done', 1], ['queued', 0]])
    expect(fixture.judgeModel.requests).toHaveLength(1)
    // The session store writes in batches; by the next day the log holds the turn.
    await vi.waitFor(async () => { expect(await fixture.ctx.sessionIndex.turnMaterial({ agentId: 'desk', sessionId: 's-2', turn: 1 }, { prior: 0, nextQuestion: false })).toBeDefined() })
    vi.setSystemTime(Date.parse('2026-03-02T00:00:01+08:00'))
    await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => [job.status, job.attempts])).toEqual([['done', 1], ['done', 1]]) })
    expect(fixture.judgeModel.requests).toHaveLength(2)
  })

  it('gives up a job that waited two days for a model, ending it failed as expired', async () => {
    useMovableClock(Date.parse('2026-03-01T10:00:00+08:00'))
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')] }, ['desk'])
    await fixture.startWorker()
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect(await fixture.jobs()).toHaveLength(1) })
    const queuedAt = (await fixture.jobs())[0]?.createdAt ?? 0

    vi.setSystemTime(queuedAt + 2 * DAY - MINUTE)
    await fixture.scanCompletedAfter(queuedAt + 2 * DAY - MINUTE)
    const beforeTwoDays = await fixture.jobs()
    vi.setSystemTime(queuedAt + 2 * DAY + 1)

    await vi.waitFor(async () => { expect(await fixture.jobs()).toEqual([expect.objectContaining({ status: 'failed', errorCode: 'expired', attempts: 0 })]) })
    expect(beforeTwoDays).toEqual([expect.objectContaining({ status: 'queued', attempts: 0 })])
    expect(fixture.judgeModel.requests).toHaveLength(0)
  })

  it('never scores a turn asked while its agent was disabled, also after the agent is enabled again', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('Returns take five days.')], judge: [judgeAnswer('returns-help')] })
    await fixture.startWorker({ model: JUDGE_MODEL })
    await fixture.ctx.flywheelStoreAgents.update('desk', { enabled: false })
    await fixture.ask('s-disabled', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect(await fixture.ctx.turnMetricsReader.records(Date.now() - DAY, Date.now(), 'desk')).toHaveLength(1) })

    await fixture.ctx.flywheelStoreAgents.update('desk', { enabled: true })
    await fixture.ask('s-enabled', 'How long do returns take?')

    await vi.waitFor(async () => { expect((await fixture.jobs()).map(job => job.status)).toEqual(['done']) })
    await fixture.scannedAfterMetrics(2)
    expect((await fixture.jobs()).map(job => job.target)).toEqual([{ kind: 'evaluate', agentId: 'desk', sessionId: 's-enabled', turn: 1 }])
    expect(fixture.judgeModel.requests).toHaveLength(1)
  })

  it('leaves an agent\'s scan position where it was while its scan fails, and moves it on once the scan works again', async () => {
    useMovableClock(Date.parse('2026-03-01T10:00:00+08:00'))
    const fixture = await workerFixture({}, ['desk'])
    await fixture.startWorker({ model: JUDGE_MODEL })
    const warnings = loggedAt(fixture, 'warn')
    const failedScans = (): number => warnings.filter(warning => warning.includes('scanning agent desk failed')).length
    const nextDay = Date.parse('2026-03-02T10:00:00+08:00')
    const repairMetrics = fixture.breakMetricsOf('2026-03-02')

    vi.setSystemTime(nextDay)
    await vi.waitFor(() => { expect(failedScans()).toBeGreaterThan(0) })
    const { scannedTo } = await fixture.agentState()
    const seenFailures = failedScans()
    await vi.waitFor(() => { expect(failedScans()).toBeGreaterThan(seenFailures + 1) })
    const afterMoreFailures = (await fixture.agentState()).scannedTo
    repairMetrics()

    await vi.waitFor(async () => { expect((await fixture.agentState()).scannedTo).toBeGreaterThanOrEqual(nextDay) })
    expect(scannedTo).toBeLessThan(nextDay)
    expect(afterMoreFailures).toBe(scannedTo)
  })

  it('purges by the clock of the time zone the store cuts days in', async () => {
    useMovableClock(Date.parse('2026-03-01T10:00:00+08:00'))
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: [judgeAnswer('order-status')] }, ['desk'], 'America/New_York')
    await fixture.startWorker({ model: JUDGE_MODEL, retentionDays: 1, purgeAfter: '23:30' })
    const hasText = async (): Promise<boolean> => (await fixture.ctx.flywheelStore.readEvaluation({ agentId: 'desk', sessionId: 's-1', turn: 1 }))?.evidence !== undefined
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect(await hasText()).toBe(true) })

    // 23:40 on 3 March in Shanghai is 10:40 in New York: the purge time has not come there.
    const shanghaiNight = Date.parse('2026-03-03T23:40:00+08:00')
    vi.setSystemTime(shanghaiNight)
    await fixture.scanCompletedAfter(shanghaiNight)
    const afterShanghaiNight = await hasText()
    vi.setSystemTime(Date.parse('2026-03-03T23:30:00-05:00'))

    await vi.waitFor(async () => { expect(await hasText()).toBe(false) })
    expect(afterShanghaiNight).toBe(true)
  })

  it('purges once a day, the first scan after the purge time', async () => {
    useMovableClock(Date.parse('2026-03-01T10:00:00+08:00'))
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.'), textResponse('Returns take five days.')], judge: [judgeAnswer('order-status'), judgeAnswer('returns-help')] })
    await fixture.startWorker({ model: JUDGE_MODEL, retentionDays: 1, purgeAfter: '23:30' })
    const hasText = async (sessionId: string): Promise<boolean> => (await fixture.ctx.flywheelStore.readEvaluation({ agentId: 'desk', sessionId, turn: 1 }))?.evidence !== undefined
    const scannedAt = async (time: string): Promise<void> => {
      vi.setSystemTime(Date.parse(time))
      await vi.waitFor(async () => { expect((await fixture.agentState()).scannedTo).toBeGreaterThan(Date.parse(time)) })
    }
    await fixture.ask('s-1', 'When does order 17 ship?')
    await vi.waitFor(async () => { expect(await hasText('s-1')).toBe(true) })

    await scannedAt('2026-03-03T23:29:00+08:00')
    expect(await hasText('s-1')).toBe(true)
    vi.setSystemTime(Date.parse('2026-03-03T23:30:00+08:00'))
    await vi.waitFor(async () => { expect(await hasText('s-1')).toBe(false) })

    await fixture.ask('s-2', 'How long do returns take?')
    await vi.waitFor(async () => { expect(await hasText('s-2')).toBe(true) })
    await scannedAt('2026-03-05T23:29:00+08:00')
    expect(await hasText('s-2')).toBe(true)
    vi.setSystemTime(Date.parse('2026-03-05T23:30:00+08:00'))
    await vi.waitFor(async () => { expect(await hasText('s-2')).toBe(false) })
  })

  it.each([
    ['a purge time that is not a time of day', { purgeAfter: '24:00' }, 'purgeAfter'],
    ['no job slot', { concurrency: 0 }, 'concurrency'],
    ['half a model', { model: { provider: 'judge' } }, 'model'],
    ['a job that may not wait at all', { jobMaxAgeMs: 0 }, 'jobMaxAgeMs'],
    ['a reservation over the daily token budget', { reserveTokensPerJob: 500, dailyTokenLimit: 499 }, 'dailyTokenLimit'],
    ['a reservation over the per-minute token budget of the highest rate tier', { reserveTokensPerJob: 401, minuteTokenLimit: 100 }, 'minuteTokenLimit'],
    ['a retention shorter than the lookback', { retentionDays: 1, lookbackMs: DAY + 1 }, 'retentionDays'],
    ['a report reservation over the daily token budget', { reserveTokensPerReport: 500, dailyTokenLimit: 499, reserveTokensPerJob: 100 }, 'reserveTokensPerReport'],
    ['a report time that is not a time of day', { reportAfter: '0:05' }, 'reportAfter'],
    ['a report deadline before the time the report is first asked for', { reportAfter: '02:00', reportDeadline: '01:59' }, 'reportDeadline'],
    ['a key it does not know, as the time zone it once had', { timeZone: 'America/New_York' }, 'unknown config key "timeZone"'],
  ])('refuses %s when it loads', async (_what, config, problem) => {
    const fixture = await workerFixture({})

    await expect(Promise.resolve(fixture.ctx.plugin(FlywheelWorkerService, config as Partial<FlywheelWorkerConfig>))).rejects.toThrow(problem)
  })

  it('loads with a reservation only the highest rate tier has room for, and a retention as long as the lookback', async () => {
    const fixture = await workerFixture({})

    await fixture.mountWorker({ reserveTokensPerJob: 400, reserveTokensPerReport: 400, minuteTokenLimit: 100, retentionDays: 1, lookbackMs: DAY })

    expect(fixture.ctx.flywheelWorker.served().map(agent => agent.agentId)).toEqual(['depot', 'desk'])
  })

  it('scores one turn on request without its standing work, and stores the judging only when asked to', async () => {
    const fixture = await workerFixture({ agents: [textResponse('It ships on Monday.')], judge: [judgeAnswer('order-status'), judgeAnswer('order-status')] })
    await fixture.mountWorker()
    await fixture.ask('s-1', 'When does order 17 ship?')
    const turn = { agentId: 'desk', sessionId: 's-1', turn: 1 }
    const { signal } = new AbortController()
    // The session store writes in batches; the worker's jobs wait for the turn the same way.
    await vi.waitFor(async () => { expect(await fixture.ctx.sessionIndex.turnMaterial(turn, { prior: 0, nextQuestion: false })).toBeDefined() })

    const unnamed = await fixture.ctx.flywheelWorker.scoreTurn(turn, { save: false, signal })
    const printed = await fixture.ctx.flywheelWorker.scoreTurn(turn, { save: false, signal, model: JUDGE_MODEL })
    const before = await fixture.ctx.flywheelStore.readEvaluation(turn)
    const stored = await fixture.ctx.flywheelWorker.scoreTurn(turn, { save: true, signal, model: JUDGE_MODEL })
    const missing = await fixture.ctx.flywheelWorker.scoreTurn({ ...turn, turn: 7 }, { save: false, signal, model: JUDGE_MODEL })

    expect(unnamed).toMatchObject({ scored: false, reason: 'no_model' })
    expect(printed).toMatchObject({ scored: true, saved: false, judging: { evaluation: { verdict: 'good' }, stamp: { model: 'judge/judge-1' } } })
    expect(before).toBeUndefined()
    expect(stored).toMatchObject({ scored: true, saved: true })
    expect(await fixture.ctx.flywheelStore.readEvaluation(turn)).toMatchObject({ verdict: 'good', capabilityId: 'order-status', revision: 1 })
    expect(missing).toMatchObject({ scored: false, reason: 'turn_missing' })
    expect(await fixture.jobs()).toEqual([])
    expect((await fixture.agentState()).blockedReason).toBeUndefined()
  })
})
