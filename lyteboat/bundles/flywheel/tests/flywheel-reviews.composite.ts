/**
 * A deep review on the flywheel composition in process (dsh-base,
 * @lyteboat/base, @lyteboat/flywheel) with the scripted model: the scoring
 * process finds the review a Studio created, judges its turns one job each,
 * and a process started after another was stopped in the middle of the
 * review goes on with the turns still waiting, asking the model nothing
 * again for a turn already judged.
 */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { FlywheelIssue } from '@lyteboat/contracts/flywheel'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import FlywheelStoreService from '@lyteboat/flywheel-store'
import FlywheelStoreAgentsService from '@lyteboat/flywheel-store/agents'
import FlywheelStoreJobsService from '@lyteboat/flywheel-store/jobs'
import FlywheelStoreReviewsService from '@lyteboat/flywheel-store/reviews'
import { postChat } from '@lyteboat/testkit/chat-client'
import { LYTEBOAT_FLYWHEEL_BUNDLES, LYTEBOAT_SERVE_BUNDLES, startComposition, type PatchOptions, type RunningComposition } from '@lyteboat/testkit/composition'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'
import { waitForSessionLog } from '@lyteboat/testkit/session-log'
import { scriptedModelEnv, startScriptedModel, withTitle, type RecordedRequest, type ScriptedModel, type ScriptedReply } from '@lyteboat/testkit/scripted-model'

const AGENTS = fileURLToPath(new URL('./fixtures/agents', import.meta.url))

/** One session's questions: each of the first four has the next one as the user's next message. */
const QUESTIONS = ['订单 17 到哪了', '那订单 18 呢', '订单 19 呢', '订单 20 呢', '订单 21 呢']

/**
 * Short waits, one job at a time, and a lease that lapses within seconds: a
 * job a stopped process left running is taken again soon after the next one
 * starts.
 */
const REVIEWING_WORKER: PatchOptions = { id: 'flywheel-worker', config: { scanIntervalMs: 50, pollIntervalMs: 20, materialRetryMs: 50, concurrency: 1, leaseMs: 2_000 } }

/** A review's call on the user's next message is told by the output it asks for. */
const isNextMessageRequest = (request: RecordedRequest): boolean => request.systemText.includes('next_turn_signal')

const isScoringRequest = (request: RecordedRequest): boolean => request.purpose === 'judge'

/** The question of the turn a scoring request is about. */
function scoredQuestionOf(request: RecordedRequest): string {
  const { turn } = JSON.parse(request.latestMessage) as { turn: { items: { kind: string; text?: string }[] } }
  return turn.items.find(item => item.kind === 'user')?.text ?? ''
}

/** The question of the turn a next-message request is about. */
const followedQuestionOf = (request: RecordedRequest): string => (JSON.parse(request.latestMessage) as { question: string }).question

/** What the judge answers for a turn's prompt: every dimension 5 on `order-status`, citing the turn's last answer. */
function judging(request: RecordedRequest): string {
  const { turn } = JSON.parse(request.latestMessage) as { turn: { items: { seq: number; kind: string }[] } }
  const scored = { status: 'assessable', score: 5, reason: '答复给出了订单的位置', evidence: [turn.items.findLast(item => item.kind === 'assistant')?.seq ?? -1] }
  return JSON.stringify({
    boundary: 'in_scope',
    summary: '助手说明了订单在哪。',
    capabilities: [{ capability: 'order-status', task_resolution: scored, groundedness: scored, skill_match: scored }],
    context_loss: { detected: false, reason: null },
    clarification: { triggered: false, capability: null, gap: null },
    new_demand: { detected: false, label: null, goal: null },
    attributions: {},
    detail_requests: [],
  })
}

describe('a deep review on lyteboat flywheel (in process, scripted model)', () => {
  const scratch = createLyteboatScratch('flywheel-reviews')
  let model: ScriptedModel
  let home: string
  let workspace: string
  let sessionId: string
  /** The Studio's side of the database: the store's services on the home's file. */
  let studioSide: Context
  /** How many scoring requests the model answers; one that arrives after them gets no answer. */
  let answeredScorings = Number.POSITIVE_INFINITY

  /** The agent answers `OK:<the message>`; the judging model scores a turn, and reads the next message as an ordinary follow-up. */
  function script(request: RecordedRequest): ScriptedReply | Promise<ScriptedReply> {
    if (isNextMessageRequest(request)) return { text: JSON.stringify({ next_turn_signal: 'neutral' }) }
    if (!isScoringRequest(request)) return { text: `OK:${request.latestMessage}` }
    if (model.requests.filter(isScoringRequest).length > answeredScorings) return new Promise<ScriptedReply>(() => undefined)
    return { text: judging(request) }
  }

  /** Serve the desk agent, ask it the questions in one session, and stop. */
  async function serveTheSession(): Promise<void> {
    const serve = startComposition({
      bundles: LYTEBOAT_SERVE_BUNDLES,
      args: ['--agents', AGENTS, '--port', '0'],
      patches: [{ id: 'chat-api', config: { auth: 'none' } }],
      cwd: workspace,
      home,
      env: scriptedModelEnv(model),
      timeoutMs: 100_000,
    })
    const chat = (await serve.waitForStdout(/^lyteboat serve: (http:\/\/127\.0\.0\.1:\d+\/chat) /mu))[1] ?? ''
    const [firstQuestion = '', ...laterQuestions] = QUESTIONS
    const first = await postChat(chat, { agent_id: 'desk', user_id: 'u-1', message: firstQuestion })
    sessionId = (first.body as { session_id: string }).session_id
    for (const message of laterQuestions) await postChat(chat, { agent_id: 'desk', user_id: 'u-1', session_id: sessionId, message })
    await waitForSessionLog(home, sessionId, log => log.filter(record => record['type'] === 'turn/end').length === QUESTIONS.length)
    const served = await serve.stop()
    expect(served.code, served.stderr).toBe(0)
  }

  async function startScoring(): Promise<RunningComposition> {
    const running = startComposition({ bundles: LYTEBOAT_FLYWHEEL_BUNDLES, args: ['--agents', AGENTS], patches: [REVIEWING_WORKER], cwd: workspace, home, env: scriptedModelEnv(model), timeoutMs: 100_000 })
    await running.waitForStdout(/^lyteboat flywheel: scoring desk /mu)
    return running
  }

  /** The review's turns in the session's order. */
  async function turnsOf(reviewId: string): Promise<FlywheelIssue[]> {
    return (await studioSide.flywheelStoreReviews.turns({ agentId: 'desk', reviewId })).toSorted((left, right) => left.turn - right.turn)
  }

  beforeAll(async () => {
    model = await startScriptedModel(withTitle(script), { apiKey: 'mock-key' })
    ;({ home, workspace } = scratch.run('flywheel'))
    await serveTheSession()
    studioSide = new Context()
    await studioSide.plugin(DatasourceSqlService, { file: join(home, 'db', 'lyteboat.sqlite') })
    await studioSide.plugin(FlywheelStoreService, { migrate: true })
    await studioSide.plugin(FlywheelStoreAgentsService)
    await studioSide.plugin(FlywheelStoreJobsService)
    await studioSide.plugin(FlywheelStoreReviewsService)
    // The store first hears of the agent after the session: the scoring process queues no scoring of its own for these turns, so every judge request is a review's.
    await studioSide.flywheelStoreAgents.sync({ agentId: 'desk', skills: [], now: Date.now() })
  })

  afterAll(async () => {
    await studioSide.fiber.dispose()
    await model.close()
    scratch.remove()
  })

  it('goes on with the turns still waiting when the scoring process is started again, and asks nothing again for a judged turn', async () => {
    const now = Date.now()
    const { review } = await studioSide.flywheelStoreReviews.create({
      agentId: 'desk', kind: 'selected', name: '深度评审 · 4 轮', scope: { requestedTurns: 4, turnLimit: 4 }, createdBy: 'eve',
      turns: [1, 2, 3, 4].map(turn => ({ sessionId, turn, askedAt: now, userId: 'u-1' })),
    }, now)
    const scoredQuestions = (): string[] => model.requests.filter(isScoringRequest).map(scoredQuestionOf)
    const followedQuestions = (): string[] => model.requests.filter(isNextMessageRequest).map(followedQuestionOf)

    // The first process is stopped while the scoring of its third turn is open: two turns are judged.
    answeredScorings = 2
    const first = await startScoring()
    await vi.waitFor(async () => {
      expect((await turnsOf(review.id)).filter(turn => turn.judgeStatus === 'done')).toHaveLength(2)
      expect(scoredQuestions()).toHaveLength(3)
    }, { timeout: 60_000, interval: 50 })
    const interrupted = await first.stop()
    const turnsAtStop = await turnsOf(review.id)
    const requestsAtStop = model.requests.length
    const judgedAtStop = turnsAtStop.filter(turn => turn.judgeStatus === 'done').map(turn => QUESTIONS[turn.turn - 1] ?? '')
    const waitingAtStop = turnsAtStop.filter(turn => turn.judgeStatus === 'pending').map(turn => QUESTIONS[turn.turn - 1] ?? '')

    answeredScorings = Number.POSITIVE_INFINITY
    const second = await startScoring()
    await vi.waitFor(async () => { expect((await studioSide.flywheelStoreReviews.read('desk', review.id))?.review.status).toBe('completed') }, { timeout: 60_000, interval: 50 })
    const resumed = await second.stop()

    expect(interrupted.code, interrupted.stderr).toBe(0)
    expect(resumed.code, resumed.stderr).toBe(0)
    expect(waitingAtStop).toHaveLength(2)
    expect((await turnsOf(review.id)).map(turn => [turn.turn, turn.judgeStatus, turn.verdict, turn.score, turn.review?.nextTurnSignal, turn.review?.reusedEvaluation])).toEqual([
      [1, 'done', 'good', 5, 'neutral', false],
      [2, 'done', 'good', 5, 'neutral', false],
      [3, 'done', 'good', 5, 'neutral', false],
      [4, 'done', 'good', 5, 'neutral', false],
    ])
    // The second process asked the two calls of each turn that was waiting, and nothing for a judged turn.
    const requestsAfterStart = model.requests.slice(requestsAtStop)
    expect(requestsAfterStart.filter(isScoringRequest).map(scoredQuestionOf).toSorted()).toEqual(waitingAtStop.toSorted())
    expect(requestsAfterStart.filter(isNextMessageRequest).map(followedQuestionOf).toSorted()).toEqual(waitingAtStop.toSorted())
    expect(requestsAfterStart).toHaveLength(4)
    for (const question of judgedAtStop) {
      expect(scoredQuestions().filter(asked => asked === question)).toHaveLength(1)
      expect(followedQuestions().filter(asked => asked === question)).toHaveLength(1)
    }
    expect((await studioSide.flywheelStoreJobs.counts('desk')).review).toEqual({ queued: 0, running: 0, done: 4, failed: 0, cancelled: 0 })
  })
})
