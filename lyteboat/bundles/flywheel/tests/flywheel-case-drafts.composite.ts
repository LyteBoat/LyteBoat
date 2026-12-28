/**
 * Eval case drafts on the flywheel composition in process (dsh-base,
 * @lyteboat/base, @lyteboat/flywheel) with the scripted model: the scoring
 * process finds the draft a Studio queued for a confirmed issue, has the
 * judging model write it from the session serve recorded, and stores it on
 * the issue, where a Studio reads it back `ready`.
 */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { FLYWHEEL_CASE_DRAFT_PROMPT_VERSION } from '@lyteboat/contracts/flywheel'
import type { FlywheelIssue, FlywheelReviewJudging } from '@lyteboat/contracts/flywheel'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import FlywheelStoreService from '@lyteboat/flywheel-store'
import FlywheelStoreAgentsService from '@lyteboat/flywheel-store/agents'
import FlywheelStoreCasesService from '@lyteboat/flywheel-store/cases'
import FlywheelStoreIssuesService from '@lyteboat/flywheel-store/issues'
import FlywheelStoreJobsService from '@lyteboat/flywheel-store/jobs'
import FlywheelStoreReviewsService from '@lyteboat/flywheel-store/reviews'
import { postChat } from '@lyteboat/testkit/chat-client'
import { LYTEBOAT_FLYWHEEL_BUNDLES, LYTEBOAT_SERVE_BUNDLES, startComposition, type PatchOptions } from '@lyteboat/testkit/composition'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'
import { waitForSessionLog } from '@lyteboat/testkit/session-log'
import { scriptedModelEnv, startScriptedModel, withTitle, type RecordedRequest, type ScriptedModel, type ScriptedReply } from '@lyteboat/testkit/scripted-model'

const AGENTS = fileURLToPath(new URL('./fixtures/agents', import.meta.url))
const MINUTE_MS = 60_000

/** Short waits, so the worker scans and polls within milliseconds. */
const FAST_WORKER: PatchOptions = { id: 'flywheel-worker', config: { scanIntervalMs: 50, pollIntervalMs: 20, materialRetryMs: 50 } }

/** What a deep review concluded of the turn. */
const JUDGING: FlywheelReviewJudging = {
  review: {
    route: 'quality', verdict: 'bad', score: 1.5,
    dimensions: [{ dimension: 'task_resolution', score: 1, rationale: '答的是订单 17，问的是订单 18。', evidence: ['OK:那订单 18 呢'] }],
    failureCategory: 'answer_quality', summary: '助手答了另一个订单。', nextTurnSignal: 'absent', reusedEvaluation: false,
  },
  stamp: { model: 'none', rubricVersion: '1', promptVersion: '1' },
  modelCalls: 0,
  usedTokens: 0,
  rawOutputs: [],
}

/** The draft the model writes: both questions, and what the second must show. */
const DRAFT = {
  turns: [{ message: '订单 17 到哪了' }, { message: '那订单 18 呢' }],
  expect: { skill: 'order-status', outcome: 'completed', text: { includes: ['订单 18'] } },
}

/** A request to draft an eval case is told by its system prompt. */
const isDraftRequest = (request: RecordedRequest): boolean => request.systemText.includes('回归用例')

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

/** The agent answers `OK:<the message>`; the judging model scores a turn, and drafts a case when it is asked for one. */
function script(request: RecordedRequest): ScriptedReply {
  if (request.purpose === 'judge') return { text: judging(request) }
  return { text: isDraftRequest(request) ? JSON.stringify(DRAFT) : `OK:${request.latestMessage}` }
}

describe('eval case drafts on lyteboat flywheel (in process, scripted model)', () => {
  const scratch = createLyteboatScratch('flywheel-case-drafts')
  let model: ScriptedModel
  let home: string
  let workspace: string
  let sessionId: string
  /** The Studio's side of the database: the store's services on the home's file. */
  let studioSide: Context
  let issue: FlywheelIssue

  /** Serve the desk agent, ask it two questions in one session, and stop. */
  async function serveTwoTurns(): Promise<void> {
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
    const first = await postChat(chat, { agent_id: 'desk', user_id: 'u-1', message: '订单 17 到哪了' })
    sessionId = (first.body as { session_id: string }).session_id
    await postChat(chat, { agent_id: 'desk', user_id: 'u-1', session_id: sessionId, message: '那订单 18 呢' })
    await waitForSessionLog(home, sessionId, log => log.filter(record => record['type'] === 'turn/end').length === 2)
    const served = await serve.stop()
    expect(served.code, served.stderr).toBe(0)
  }

  /** Make the session's second turn a confirmed issue whose model draft is asked for, as a review, a person, and the Studio leave it. */
  async function queueDraft(): Promise<FlywheelIssue> {
    const now = Date.now()
    await studioSide.flywheelStoreAgents.sync({ agentId: 'desk', skills: [], now })
    const created = await studioSide.flywheelStoreReviews.create({
      agentId: 'desk', kind: 'selected', name: '深度评审 · 1 轮', scope: { requestedTurns: 1, turnLimit: 1 }, createdBy: 'eve',
      turns: [{ sessionId, turn: 2, askedAt: now, userId: 'u-1' }],
    }, now)
    const claim = await studioSide.flywheelStoreJobs.claim({ workerId: 'reviewer', now, leaseMs: MINUTE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['review'] })
    if (claim === undefined) throw new Error('the review left no job to lease')
    await studioSide.flywheelStoreReviews.recordTurn(claim, { kind: 'judged', judging: JUDGING }, now)
    const [reviewed] = created.turns
    if (reviewed === undefined) throw new Error('the review has no turn')
    await studioSide.flywheelStoreIssues.confirm({ agentId: 'desk', issueId: reviewed.id, state: 'confirmed', actor: 'eve' }, now)
    expect(await studioSide.flywheelStoreCases.requestDrafts('desk', [reviewed.id], 'batch-1', now)).toBe(1)
    return reviewed
  }

  beforeAll(async () => {
    model = await startScriptedModel(withTitle(script), { apiKey: 'mock-key' })
    ;({ home, workspace } = scratch.run('flywheel'))
    await serveTwoTurns()
    studioSide = new Context()
    await studioSide.plugin(DatasourceSqlService, { file: join(home, 'db', 'lyteboat.sqlite') })
    await studioSide.plugin(FlywheelStoreService, { migrate: true })
    await studioSide.plugin(FlywheelStoreAgentsService)
    await studioSide.plugin(FlywheelStoreJobsService)
    await studioSide.plugin(FlywheelStoreReviewsService)
    await studioSide.plugin(FlywheelStoreIssuesService)
    await studioSide.plugin(FlywheelStoreCasesService)
    issue = await queueDraft()
  })

  afterAll(async () => {
    await studioSide.fiber.dispose()
    await model.close()
    scratch.remove()
  })

  it('writes the queued draft of a confirmed issue with the judging model, and the issue reads it back ready', async () => {
    expect((await studioSide.flywheelStoreIssues.read('desk', issue.id))?.caseDraft).toEqual({ status: 'queued' })

    const running = startComposition({ bundles: LYTEBOAT_FLYWHEEL_BUNDLES, args: ['--agents', AGENTS], patches: [FAST_WORKER], cwd: workspace, home, env: scriptedModelEnv(model), timeoutMs: 100_000 })
    await running.waitForStdout(/^lyteboat flywheel: scoring desk /mu)
    await vi.waitFor(async () => { expect((await studioSide.flywheelStoreIssues.read('desk', issue.id))?.caseDraft?.status).toBe('ready') }, { timeout: 60_000, interval: 50 })
    const run = await running.stop()

    expect(run.code, run.stderr).toBe(0)
    expect(await studioSide.flywheelStoreIssues.read('desk', issue.id)).toMatchObject({
      status: 'confirmed',
      caseDraft: { status: 'ready', draft: { contextKeys: [], turns: DRAFT.turns, expect: DRAFT.expect, writtenByModel: true }, stamp: { promptVersion: FLYWHEEL_CASE_DRAFT_PROMPT_VERSION } },
    })
    expect((await studioSide.flywheelStoreJobs.counts('desk')).draft).toEqual({ queued: 0, running: 0, done: 1, failed: 0, cancelled: 0 })
    const drafting = model.requests.filter(isDraftRequest)
    expect(drafting).toHaveLength(1)
    const prompt = JSON.parse(drafting[0]?.latestMessage ?? '{}') as { issue: { verdict: string }; prior: { question: string }[]; skills: string[] }
    expect(prompt.issue.verdict).toBe('bad')
    expect(prompt.prior.map(exchange => exchange.question)).toEqual(['订单 17 到哪了'])
    expect(prompt.skills).toEqual(['order-status', 'returns-help'])
  })
})
