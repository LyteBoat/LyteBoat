/**
 * Deep reviews and the issue ledger on the studio composition in process
 * (dsh-base, @lyteboat/base, @lyteboat/studio), over the database a scoring
 * process made and keeps writing: an editor starts a review of chosen turns,
 * the scoring process's store judges them, the editor reads the review,
 * confirms one of its turns as an issue and marks it fixed, each change
 * audited under the editor's account. A viewer's same requests are refused,
 * and the turn list a viewer may read names no review.
 */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { FlywheelEvaluationRecord, FlywheelReviewJudging, FlywheelVerdict } from '@lyteboat/contracts/flywheel'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import FlywheelStoreService from '@lyteboat/flywheel-store'
import FlywheelStoreAgentsService from '@lyteboat/flywheel-store/agents'
import FlywheelStoreIssuesService from '@lyteboat/flywheel-store/issues'
import FlywheelStoreJobsService from '@lyteboat/flywheel-store/jobs'
import FlywheelStoreReviewsService from '@lyteboat/flywheel-store/reviews'
import { setStudioAccount, setStudioGrant } from '@lyteboat/studio-auth/accounts'
import { LYTEBOAT_STUDIO_BUNDLES, startComposition, type RunningComposition } from '@lyteboat/testkit/composition'
import { readJsonLines } from '@lyteboat/testkit/json-lines'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'

const AGENTS = fileURLToPath(new URL('./fixtures/agents', import.meta.url))
const MINUTE_MS = 60_000
const DAY_MS = 86_400_000

/** One answer of the Studio's API. */
interface StudioAnswer {
  status: number
  body: Record<string, unknown>
}

/** One turn of session `s1` of `helper` as a scoring process stores its automatic evaluation. */
function scoredTurn(turn: number, score: number, verdict: FlywheelVerdict, askedAt: number): FlywheelEvaluationRecord {
  return {
    agentId: 'helper',
    sessionId: 's1',
    turn,
    userId: 'u1',
    askedAt,
    outcome: 'completed',
    firstTurn: turn === 1,
    questionExcerpt: `question ${String(turn)}`,
    judging: {
      evaluation: {
        boundary: 'in_scope',
        summary: `The agent answered question ${String(turn)}.`,
        capabilities: [],
        dimensionScores: { task_resolution: Math.round(score), groundedness: Math.round(score), skill_match: Math.round(score) },
        score,
        verdict,
        verification: 'light_only',
        attributions: [],
        evidence: [{ seq: 3, role: 'assistant', excerpt: 'Here is the answer.' }],
      },
      stamp: { model: 'mock/judge', rubricVersion: '1', promptVersion: '1' },
      modelCalls: 0,
      usedTokens: 0,
      rawOutputs: ['{"boundary":"in_scope"}'],
      cuts: [],
    },
  }
}

/** A deep review's judging of one turn with the verdict given. */
function reviewJudging(verdict: FlywheelVerdict, score: number): FlywheelReviewJudging {
  return {
    review: {
      route: 'quality',
      verdict,
      score,
      dimensions: [{ dimension: 'task_resolution', score: Math.round(score), rationale: 'The question stayed open.', evidence: ['Here is the answer.'] }],
      failureCategory: 'answer_quality',
      summary: 'The agent answered another question.',
      nextTurnSignal: 'absent',
      reusedEvaluation: true,
    },
    stamp: { model: 'mock/judge', rubricVersion: '1', promptVersion: '1' },
    modelCalls: 2,
    usedTokens: 300,
    rawOutputs: ['{"skill_compliance":"unknown"}'],
  }
}

describe('deep reviews and the issue ledger on lyteboat studio (in process)', () => {
  const scratch = createLyteboatScratch('studio-flywheel-reviews')
  /** The scoring process's side of the database: the store's services on the home's file. */
  let scoring: Context
  let studio: RunningComposition
  let origin: string
  let home: string
  let reviewId = ''
  let issueIds: string[] = []

  async function call(method: string, path: string, token: string, body?: unknown): Promise<StudioAnswer> {
    const response = await fetch(`${origin}/api/studio/${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...body === undefined ? {} : { 'content-type': 'application/json' } },
      ...body === undefined ? {} : { body: JSON.stringify(body) },
    })
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  }

  async function login(username: string): Promise<string> {
    const response = await fetch(`${origin}/api/studio/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: `pw-${username}` }) })
    expect(response.status).toBe(200)
    return (await response.json() as { token: string }).token
  }

  /** Say the scoring process serves `helper` now, so the Studio takes work for it. */
  async function beat(): Promise<void> {
    await scoring.flywheelStoreAgents.heartbeat('helper', { workerId: 'w1', now: Date.now() })
  }

  beforeAll(async () => {
    const run = scratch.run('studio')
    home = run.home
    for (const [username, role] of [['root', 'admin'], ['eve', 'editor'], ['vera', 'viewer']] as const) {
      setStudioAccount(join(home, 'studio'), username, { password: `pw-${username}` })
      setStudioGrant(join(home, 'studio'), username, role, 'cli')
    }
    scoring = new Context()
    await scoring.plugin(DatasourceSqlService, { file: join(home, 'db', 'lyteboat.sqlite') })
    await scoring.plugin(FlywheelStoreService, { migrate: true })
    await scoring.plugin(FlywheelStoreAgentsService)
    await scoring.plugin(FlywheelStoreJobsService)
    await scoring.plugin(FlywheelStoreReviewsService)
    await scoring.plugin(FlywheelStoreIssuesService)
    const now = Date.now()
    await scoring.flywheelStoreAgents.sync({ agentId: 'helper', skills: [], now })
    for (const record of [scoredTurn(1, 1.5, 'bad', now - 3 * MINUTE_MS), scoredTurn(2, 3, 'fair', now - 2 * MINUTE_MS), scoredTurn(3, 4.6, 'good', now - MINUTE_MS)]) {
      await scoring.flywheelStore.recordEvaluation(record, { now })
    }
    studio = startComposition({ bundles: LYTEBOAT_STUDIO_BUNDLES, args: ['--agents', AGENTS, '--port', '0'], cwd: run.workspace, home, env: {}, timeoutMs: 170_000 })
    const [, port] = await studio.waitForStdout(/^lyteboat studio: http:\/\/127\.0\.0\.1:(\d+)\/studio\/ \(internal sign-in\)$/mu) as unknown as [string, string]
    await studio.waitForStdout(/^lyteboat studio: agents /mu)
    origin = `http://127.0.0.1:${port}`
  })

  afterAll(async () => {
    await studio.stop()
    await scoring.fiber.dispose()
    scratch.remove()
  })

  it('refuses an editor\'s review while no scoring process serves the agent, and starts it once one does', async () => {
    const editor = await login('eve')
    const request = { agentId: 'helper', turns: [{ sessionId: 's1', turn: 1 }, { sessionId: 's1', turn: 2 }] }

    const unserved = await call('POST', 'flywheel/reviews', editor, request)
    await beat()
    const started = await call('POST', 'flywheel/reviews', editor, request)
    const list = await call('GET', 'flywheel/reviews?agent=helper', editor)

    expect(unserved).toMatchObject({ status: 412, body: { error: { code: 'precondition_failed' } } })
    expect(started).toEqual({ status: 200, body: { reviewId: expect.any(String), turns: 2 } })
    reviewId = started.body['reviewId'] as string
    expect(list).toMatchObject({ status: 200, body: { reviews: [{ id: reviewId, kind: 'selected', name: '深度评审 · 2 轮', status: 'running', createdBy: 'eve', summary: { turns: 2, judged: 0 } }] } })
  })

  it('shows the editor the review the scoring process judged, its turns the worst first', async () => {
    const editor = await login('eve')
    for (const [verdict, score] of [['bad', 1.5], ['fair', 3]] as const) {
      const now = Date.now() + 1_000
      const claim = await scoring.flywheelStoreJobs.claim({ workerId: 'w1', now, leaseMs: 2 * MINUTE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['review'] })
      if (claim === undefined) throw new Error('the review left no job to lease')
      await scoring.flywheelStoreReviews.recordTurn(claim, { kind: 'judged', judging: reviewJudging(verdict, score) }, now)
    }

    const detail = await call('GET', `flywheel/reviews/${reviewId}?agent=helper`, editor)
    const turns = await call('GET', `flywheel/reviews/${reviewId}/turns?agent=helper`, editor)
    const ofSession = await call('GET', 'flywheel/agents/helper/sessions/s1/reviews', editor)

    expect(detail).toMatchObject({
      status: 200,
      body: { review: { status: 'completed', summary: { turns: 2, judged: 2, verdicts: { bad: 1, fair: 1, good: 0, uncertain: 0 }, usedTokens: 600 } }, categories: [{ category: 'answer_quality', count: 2 }] },
    })
    expect(turns).toMatchObject({
      status: 200,
      body: { turns: [{ turn: 1, verdict: 'bad', status: 'open', questionExcerpt: 'question 1', reviewName: '深度评审 · 2 轮', caseFile: null }, { turn: 2, verdict: 'fair', status: 'open' }] },
    })
    issueIds = (turns.body['turns'] as { id: string }[]).map(turn => turn.id)
    expect((ofSession.body['turns'] as { id: string }[]).map(turn => turn.id).toSorted()).toEqual(issueIds.toSorted())
  })

  it('lets the editor confirm one turn as an issue and mark it fixed, each change audited under the editor\'s account', async () => {
    const editor = await login('eve')
    const [issueId = ''] = issueIds

    const confirmed = await call('POST', `flywheel/issues/${issueId}/confirm`, editor, { agentId: 'helper', state: 'confirmed', rootCause: 'The lookup ran with the wrong id.' })
    const tooEarly = await call('POST', 'flywheel/issues/fix', editor, { agentId: 'helper', issueIds, fixVersion: '0.1.1' })
    const fixed = await call('POST', 'flywheel/issues/fix', editor, { agentId: 'helper', issueIds: [issueId], fixVersion: '0.1.1' })
    const ledger = await call('GET', 'flywheel/issues?agent=helper', editor)

    expect(confirmed).toMatchObject({ status: 200, body: { id: issueId, status: 'confirmed', confirmedBy: 'eve', rootCause: 'The lookup ran with the wrong id.' } })
    expect(tooEarly).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
    expect(fixed).toEqual({ status: 200, body: { updated: 1, reviewId: null } })
    expect(ledger).toMatchObject({
      status: 200,
      body: {
        counts: { open: 1, confirmed: 0, converted: 0, fixed: 1, verified: 0, reopened: 0, dismissed: 0 },
        issues: [{ turn: 2, status: 'open' }, { turn: 1, status: 'fixed', fixVersion: '0.1.1', reviewName: '深度评审 · 2 轮' }],
      },
    })
    expect(readJsonLines<Record<string, unknown>>(join(home, 'studio', 'audit.jsonl')).map(({ actor, action }) => [actor, action])).toEqual([
      ['eve', 'flywheel.review.create'], ['eve', 'flywheel.issue.confirm'], ['eve', 'flywheel.issue.fix'],
    ])
  })

  it('refuses a viewer every one of those requests, and changes nothing', async () => {
    const viewer = await login('vera')
    const [issueId = ''] = issueIds
    await beat()

    const answers = [
      await call('POST', 'flywheel/reviews', viewer, { agentId: 'helper', turns: [{ sessionId: 's1', turn: 3 }] }),
      await call('GET', 'flywheel/reviews?agent=helper', viewer),
      await call('GET', `flywheel/reviews/${reviewId}?agent=helper`, viewer),
      await call('GET', `flywheel/reviews/${reviewId}/turns?agent=helper`, viewer),
      await call('GET', 'flywheel/agents/helper/sessions/s1/reviews', viewer),
      await call('POST', `flywheel/reviews/${reviewId}/cancel`, viewer, { agentId: 'helper' }),
      await call('DELETE', `flywheel/reviews/${reviewId}?agent=helper`, viewer),
      await call('GET', 'flywheel/issues?agent=helper', viewer),
      await call('POST', `flywheel/issues/${issueId}/confirm`, viewer, { agentId: 'helper', state: 'rejected' }),
      await call('POST', 'flywheel/issues/fix', viewer, { agentId: 'helper', issueIds: [issueId], fixVersion: '0.1.2' }),
      await call('POST', 'flywheel/issues/verify', viewer, { agentId: 'helper', issueIds: [issueId], action: 'verified' }),
    ]

    expect(answers.map(answer => [answer.status, (answer.body['error'] as { code: string } | undefined)?.code])).toEqual(answers.map(() => [403, 'forbidden']))
    expect(await scoring.flywheelStoreReviews.list('helper')).toMatchObject([{ id: reviewId, status: 'completed' }])
    expect(await scoring.flywheelStoreIssues.read('helper', issueId)).toMatchObject({ status: 'fixed', fixVersion: '0.1.1' })
    expect(readJsonLines(join(home, 'studio', 'audit.jsonl'))).toHaveLength(3)
  })

  it('answers a viewer the judged turns without naming a review or an issue', async () => {
    const viewer = await login('vera')
    const editor = await login('eve')
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
    const days = `from=${day.format(Date.now() - DAY_MS)}&to=${day.format(Date.now())}`

    const forViewer = await call('GET', `flywheel/evaluations?agent=helper&${days}`, viewer)
    const forEditor = await call('GET', `flywheel/evaluations?agent=helper&${days}`, editor)

    expect(forViewer.status).toBe(200)
    expect((forViewer.body['rows'] as { turn: number; review: unknown }[]).map(row => [row.turn, row.review])).toEqual([[3, null], [2, null], [1, null]])
    const text = JSON.stringify(forViewer.body)
    for (const named of [reviewId, ...issueIds]) expect(text).not.toContain(named)
    // The same list names each reviewed turn's review turn to an editor, so the viewer's answer left something out.
    expect((forEditor.body['rows'] as { turn: number; review: { issueId: string } | null }[]).map(row => [row.turn, row.review?.issueId ?? null])).toEqual([[3, null], [2, issueIds[1]], [1, issueIds[0]]])
  })
})
