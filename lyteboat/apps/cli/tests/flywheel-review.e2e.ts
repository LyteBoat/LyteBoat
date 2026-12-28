/**
 * A deep review across a killed scoring process, on the built launcher, each
 * step a process of its own on one home: serve answers a session, the scoring
 * process scores its turns, an operator starts a review of four of them in
 * the Studio, the scoring process is killed while the third turn's call is
 * open, and the next scoring process judges the turns still waiting and asks
 * the model nothing again for a turn already judged.
 */
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { LyteboatFlywheelStatus } from '@lyteboat/contracts/cli'
import { FLYWHEEL_GENERAL_CAPABILITY } from '@lyteboat/contracts/flywheel'
import { postChat } from '@lyteboat/testkit/chat-client'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'
import { scriptedModelEnv, startScriptedModel, withTitle, type RecordedRequest, type ScriptedModel, type ScriptedReply } from '@lyteboat/testkit/scripted-model'
import { runLyteboat, startLyteboat } from './support/lyteboat-process.ts'

const AGENTS = fileURLToPath(new URL('./fixtures/agents', import.meta.url))

/** Short waits, one job at a time, and a lease that lapses within seconds. */
const REVIEW_WORKER_PATCH = fileURLToPath(new URL('./fixtures/flywheel-review.patch.yml', import.meta.url))

/** One session's questions: each of the first four has the next one as the user's next message. */
const QUESTIONS = ['hello one', 'hello two', 'hello three', 'hello four', 'hello five']

const FLYWHEEL_ARGS = ['flywheel', '--patch', REVIEW_WORKER_PATCH, '--agents', AGENTS, '--model', 'deepseek-official/deepseek-flash']
const SCORING_LINE = /^lyteboat flywheel: scoring echo \(deepseek-official\/deepseek-flash\)$/mu

/** A review's call on the user's next message is told by the output it asks for. */
const isNextMessageRequest = (request: RecordedRequest): boolean => request.systemText.includes('next_turn_signal')

/** The question of the turn a next-message request is about. */
const followedQuestionOf = (request: RecordedRequest): string => (JSON.parse(request.latestMessage) as { question: string }).question

/** What the judge answers for a turn: the echo agent has no skill, so the turn is scored under the general capability every agent has. */
function judging(request: RecordedRequest): string {
  const { turn } = JSON.parse(request.latestMessage) as { turn: { items: { seq: number; kind: string }[] } }
  const scored = { status: 'assessable', score: 5, reason: 'The answer repeats the question, as asked.', evidence: [turn.items.findLast(item => item.kind === 'assistant')?.seq ?? -1] }
  return JSON.stringify({
    boundary: 'in_scope',
    summary: 'The agent echoed the question.',
    capabilities: [{ capability: FLYWHEEL_GENERAL_CAPABILITY.name, task_resolution: scored, groundedness: scored, skill_match: scored }],
    context_loss: { detected: false, reason: null },
    clarification: { triggered: false, capability: null, gap: null },
    new_demand: { detected: false, label: null, goal: null },
    attributions: {},
    detail_requests: [],
  })
}

describe('a deep review across a killed scoring process (built bin, scripted model)', () => {
  const scratch = createLyteboatScratch('flywheel-review-smoke')
  let model: ScriptedModel
  /** How many next-message requests the model answers; one that arrives after them gets no answer. */
  let answeredNextMessages = Number.POSITIVE_INFINITY

  /** The agent answers a fixed line; the judging model scores a turn, and reads the next message as an ordinary follow-up. */
  function script(request: RecordedRequest): ScriptedReply | Promise<ScriptedReply> {
    if (request.purpose === 'judge') return { text: judging(request) }
    if (!isNextMessageRequest(request)) return { text: 'REVIEW-SMOKE-OK' }
    if (model.requests.filter(isNextMessageRequest).length > answeredNextMessages) return new Promise<ScriptedReply>(() => undefined)
    return { text: JSON.stringify({ next_turn_signal: 'neutral' }) }
  }

  beforeAll(async () => {
    model = await startScriptedModel(withTitle(script), { apiKey: 'mock-key' })
  })

  afterAll(async () => {
    await model.close()
    scratch.remove()
  })

  it('judges the turns still waiting after the scoring process was killed, and asks nothing again for a judged turn', async () => {
    const { home, workspace } = scratch.run('review')
    const env = { LYTEBOAT_HOME: home, ...scriptedModelEnv(model) }
    await runLyteboat(['studio', 'account', 'add', 'root', '--role', 'admin'], { cwd: workspace, env, input: 'pw\n' })
    const killed = startLyteboat(FLYWHEEL_ARGS, { cwd: workspace, env })
    const serve = startLyteboat(['serve', '--agents', AGENTS, '--port', '0'], { cwd: workspace, env })
    const studio = startLyteboat(['studio', '--agents', AGENTS, '--port', '0'], { cwd: workspace, env })
    let resumed: ReturnType<typeof startLyteboat> | undefined
    const nextMessageQuestions = (): string[] => model.requests.filter(isNextMessageRequest).map(followedQuestionOf)
    try {
      await killed.waitForStdout(SCORING_LINE, 90_000)
      const chat = (await serve.waitForStdout(/^lyteboat serve: (http:\/\/127\.0\.0\.1:\d+\/chat) /mu, 90_000))[1] ?? ''
      const origin = (await studio.waitForStdout(/lyteboat studio: (http:\/\/127\.0\.0\.1:\d+)\/studio\/ \(internal sign-in\)/u, 90_000))[1] ?? ''
      const login = await fetch(`${origin}/api/studio/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'root', password: 'pw' }) })
      const headers = { authorization: `Bearer ${(await login.json() as { token: string }).token}`, 'content-type': 'application/json' }
      const status = async (): Promise<LyteboatFlywheelStatus> => JSON.parse((await runLyteboat(['flywheel', 'status', '--result', 'json'], { cwd: workspace, env })).stdout) as LyteboatFlywheelStatus
      await vi.waitFor(async () => { expect((await status()).agents.map(agent => agent.agentId)).toEqual(['echo']) }, { timeout: 60_000, interval: 500 })

      const [firstQuestion = '', ...laterQuestions] = QUESTIONS
      const first = await postChat(chat, { agent_id: 'echo', user_id: 'u-1', message: firstQuestion })
      const sessionId = (first.body as { session_id: string }).session_id
      for (const message of laterQuestions) await postChat(chat, { agent_id: 'echo', user_id: 'u-1', session_id: sessionId, message })
      // Every turn has its automatic evaluation before the review starts, so a review turn asks the model only about the next message.
      await vi.waitFor(async () => { expect((await status()).jobs?.evaluate).toMatchObject({ done: QUESTIONS.length, failed: 0 }) }, { timeout: 90_000, interval: 500 })

      // The Studio started beside the scoring process and reads the tables' state on a timer: it may still hold the state from before they existed.
      await vi.waitFor(async () => {
        expect(await (await fetch(`${origin}/api/studio/config/flywheel`, { headers })).json()).toMatchObject({ available: true })
      }, { timeout: 60_000, interval: 500 })

      answeredNextMessages = 2
      const started = await fetch(`${origin}/api/studio/flywheel/reviews`, { method: 'POST', headers, body: JSON.stringify({ agentId: 'echo', turns: [1, 2, 3, 4].map(turn => ({ sessionId, turn })) }) })
      const review = await started.json() as { reviewId: string; turns: number }
      expect(started.status, JSON.stringify(review)).toBe(200)
      expect(review.turns).toBe(4)
      const reviewTurns = async (): Promise<{ turn: number; judgeStatus: string }[]> => {
        const answer = await (await fetch(`${origin}/api/studio/flywheel/reviews/${review.reviewId}/turns?agent=echo`, { headers })).json() as { turns: { turn: number; judgeStatus: string }[] }
        return answer.turns.toSorted((left, right) => left.turn - right.turn)
      }
      // The scoring process is killed while its third turn's call is open: two turns are judged.
      await vi.waitFor(async () => {
        expect((await reviewTurns()).filter(turn => turn.judgeStatus === 'done')).toHaveLength(2)
        expect(nextMessageQuestions()).toHaveLength(3)
      }, { timeout: 90_000, interval: 200 })
      await killed.stop('SIGKILL')
      const turnsAtKill = await reviewTurns()
      const askedBeforeKill = nextMessageQuestions().length
      const judgedAtKill = turnsAtKill.filter(turn => turn.judgeStatus === 'done').map(turn => QUESTIONS[turn.turn - 1] ?? '')
      const waitingAtKill = turnsAtKill.filter(turn => turn.judgeStatus === 'pending').map(turn => QUESTIONS[turn.turn - 1] ?? '')

      answeredNextMessages = Number.POSITIVE_INFINITY
      resumed = startLyteboat(FLYWHEEL_ARGS, { cwd: workspace, env })
      await resumed.waitForStdout(SCORING_LINE, 90_000)
      await vi.waitFor(async () => { expect((await reviewTurns()).map(turn => turn.judgeStatus)).toEqual(['done', 'done', 'done', 'done']) }, { timeout: 90_000, interval: 200 })

      expect(waitingAtKill).toHaveLength(2)
      expect((await status()).jobs?.review).toEqual({ queued: 0, running: 0, done: 4, failed: 0, cancelled: 0 })
      // The second process asked once for each turn that was waiting, and nothing for a judged one.
      expect(nextMessageQuestions().slice(askedBeforeKill).toSorted()).toEqual(waitingAtKill.toSorted())
      for (const question of judgedAtKill) expect(nextMessageQuestions().filter(asked => asked === question)).toHaveLength(1)
    } finally {
      const codes = [await studio.stop('SIGTERM'), await (resumed ?? killed).stop('SIGTERM'), await serve.stop('SIGTERM')]
      expect(codes, `${studio.output()}\n${killed.output()}\n${resumed?.output() ?? ''}\n${serve.output()}`).toEqual([0, 0, 0])
    }
  })
})
