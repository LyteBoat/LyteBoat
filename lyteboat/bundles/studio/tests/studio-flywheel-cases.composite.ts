/**
 * From a confirmed issue to an eval case on the studio composition in process
 * (dsh-base, @lyteboat/base, @lyteboat/studio), over the sessions serve
 * recorded and the database a scoring process made: an editor reads the
 * issue's case draft with the mobile number of an earlier question taken
 * out, writes the case, and finds its file in the agent's `evals/` directory,
 * loaded by the eval pages without an error; a case that repeats what the
 * served request carried, or names a skill the agent does not have, is
 * refused; the scoring process is asked for
 * the model's draft; each change is audited under the editor's account. A
 * viewer's same requests are refused. The Studio runs with the formats it
 * redacts when a deployment configures none.
 */
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { FlywheelIssue, FlywheelReviewJudging } from '@lyteboat/contracts/flywheel'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import FlywheelStoreService from '@lyteboat/flywheel-store'
import FlywheelStoreAgentsService from '@lyteboat/flywheel-store/agents'
import FlywheelStoreIssuesService from '@lyteboat/flywheel-store/issues'
import FlywheelStoreJobsService from '@lyteboat/flywheel-store/jobs'
import FlywheelStoreReviewsService from '@lyteboat/flywheel-store/reviews'
import { setStudioAccount, setStudioGrant } from '@lyteboat/studio-auth/accounts'
import { postChat } from '@lyteboat/testkit/chat-client'
import { LYTEBOAT_SERVE_BUNDLES, LYTEBOAT_STUDIO_BUNDLES, startComposition, type RunningComposition } from '@lyteboat/testkit/composition'
import { readJsonLines } from '@lyteboat/testkit/json-lines'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'
import { scriptedModelEnv, startScriptedModel, withTitle, type ScriptedModel } from '@lyteboat/testkit/scripted-model'
import { waitForSessionLog } from '@lyteboat/testkit/session-log'

const AGENTS = fileURLToPath(new URL('./fixtures/agents', import.meta.url))
const WORKSPACE_MODULES = fileURLToPath(new URL('../../../../node_modules', import.meta.url))
const MINUTE_MS = 60_000

const FIRST_QUESTION = '我的手机号是 13800138000，有结果了打给我'
const TARGET_QUESTION = '帮我查一下报价'
/** What the two turns' requests carried; a case names the keys and never these values. */
const SERVED_CONTEXT = { channel: 'app', member: 'M-88104' }

/** One answer of the Studio's API. */
interface StudioAnswer {
  status: number
  body: Record<string, unknown>
}

/** What a deep review concluded of the turn. */
const JUDGING: FlywheelReviewJudging = {
  review: {
    route: 'quality', verdict: 'bad', score: 1.5,
    dimensions: [{ dimension: 'task_resolution', score: 1, rationale: '没有给出报价。', evidence: ['OK:帮我查一下报价'] }],
    failureCategory: 'answer_quality', summary: '助手没有查报价。', nextTurnSignal: 'absent', reusedEvaluation: false,
  },
  stamp: { model: 'none', rubricVersion: '1', promptVersion: '1' },
  modelCalls: 0,
  usedTokens: 0,
  rawOutputs: [],
}

describe('from a confirmed issue to an eval case on lyteboat studio (in process, scripted model)', () => {
  const scratch = createLyteboatScratch('studio-flywheel-cases')
  let model: ScriptedModel
  /** The scoring process's side of the database: the store's services on the home's file. */
  let scoring: Context
  let studio: RunningComposition
  let origin: string
  let home: string
  let evalsDir: string
  let sessionId: string
  let issue: FlywheelIssue
  let caseId = ''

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

  /** The audit log's lines; none before the first audited change makes the file. */
  const audited = (): Record<string, unknown>[] => {
    const file = join(home, 'studio', 'audit.jsonl')
    return existsSync(file) ? readJsonLines<Record<string, unknown>>(file) : []
  }
  const caseFiles = (): string[] => existsSync(evalsDir) ? readdirSync(evalsDir) : []

  /** Serve the desk agent, ask it the two questions in one session, and stop. */
  async function serveTwoTurns(agents: string, workspace: string): Promise<void> {
    const serve = startComposition({
      bundles: LYTEBOAT_SERVE_BUNDLES,
      args: ['--agents', agents, '--port', '0'],
      patches: [{ id: 'chat-api', config: { auth: 'none' } }],
      cwd: workspace,
      home,
      env: scriptedModelEnv(model),
      timeoutMs: 170_000,
    })
    const chat = (await serve.waitForStdout(/^lyteboat serve: (http:\/\/127\.0\.0\.1:\d+\/chat) \(agents: desk\)$/mu))[1] ?? ''
    const first = await postChat(chat, { agent_id: 'desk', user_id: 'u-1', message: FIRST_QUESTION, context: SERVED_CONTEXT })
    sessionId = (first.body as { session_id: string }).session_id
    await postChat(chat, { agent_id: 'desk', user_id: 'u-1', session_id: sessionId, message: TARGET_QUESTION, context: SERVED_CONTEXT })
    await waitForSessionLog(home, sessionId, log => log.filter(record => record['type'] === 'turn/end').length === 2)
    await serve.stop()
  }

  /** Make the session's second turn a confirmed issue, as a deep review and a person leave it. */
  async function confirmedIssue(): Promise<FlywheelIssue> {
    const now = Date.now()
    await scoring.flywheelStoreAgents.sync({ agentId: 'desk', skills: [], now })
    const created = await scoring.flywheelStoreReviews.create({
      agentId: 'desk', kind: 'selected', name: '深度评审 · 1 轮', scope: { requestedTurns: 1, turnLimit: 1 }, createdBy: 'eve',
      turns: [{ sessionId, turn: 2, askedAt: now, userId: 'u-1' }],
    }, now)
    const claim = await scoring.flywheelStoreJobs.claim({ workerId: 'w1', now, leaseMs: 2 * MINUTE_MS, reserveTokens: 0, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000, kinds: ['review'] })
    if (claim === undefined) throw new Error('the review left no job to lease')
    await scoring.flywheelStoreReviews.recordTurn(claim, { kind: 'judged', judging: JUDGING }, now)
    const [reviewed] = created.turns
    if (reviewed === undefined) throw new Error('the review has no turn')
    await scoring.flywheelStoreIssues.confirm({ agentId: 'desk', issueId: reviewed.id, state: 'confirmed', actor: 'eve' }, now)
    return reviewed
  }

  beforeAll(async () => {
    model = await startScriptedModel(withTitle(request => ({ text: `OK:${request.latestMessage}` })), { apiKey: 'mock-key' })
    const run = scratch.run('shared')
    home = run.home
    for (const [username, role] of [['eve', 'editor'], ['vera', 'viewer']] as const) {
      setStudioAccount(join(home, 'studio'), username, { password: `pw-${username}` })
      setStudioGrant(join(home, 'studio'), username, role, 'cli')
    }
    // The case file is written into the agent's directory, so the agent is a copy; its row resolves dsh's packages from the repository.
    const agents = join(scratch.root, 'agents')
    cpSync(join(AGENTS, 'desk'), join(agents, 'desk'), { recursive: true })
    symlinkSync(WORKSPACE_MODULES, join(scratch.root, 'node_modules'))
    evalsDir = join(agents, 'desk', 'evals')
    await serveTwoTurns(agents, run.workspace)
    scoring = new Context()
    await scoring.plugin(DatasourceSqlService, { file: join(home, 'db', 'lyteboat.sqlite') })
    await scoring.plugin(FlywheelStoreService, { migrate: true })
    await scoring.plugin(FlywheelStoreAgentsService)
    await scoring.plugin(FlywheelStoreJobsService)
    await scoring.plugin(FlywheelStoreReviewsService)
    await scoring.plugin(FlywheelStoreIssuesService)
    issue = await confirmedIssue()
    // The harness keeps one profile per home; Studio shares serve's home (its sessions), not serve's bundles.
    rmSync(join(home, 'profiles'), { recursive: true, force: true })
    studio = startComposition({ bundles: LYTEBOAT_STUDIO_BUNDLES, args: ['--agents', agents, '--port', '0'], cwd: run.workspace, home, env: scriptedModelEnv(model), timeoutMs: 170_000 })
    const [, port] = await studio.waitForStdout(/^lyteboat studio: http:\/\/127\.0\.0\.1:(\d+)\/studio\/ \(internal sign-in\)$/mu) as unknown as [string, string]
    await studio.waitForStdout(/^lyteboat studio: agents /mu)
    origin = `http://127.0.0.1:${port}`
  })

  afterAll(async () => {
    await studio.stop()
    await scoring.fiber.dispose()
    await model.close()
    scratch.remove()
  })

  it('answers an editor the issue\'s case draft with the earlier question\'s mobile number taken out and the context\'s key names only', async () => {
    const editor = await login('eve')

    const draft = await call('GET', `flywheel/issues/${issue.id}/case-draft?agent=desk`, editor)

    expect(draft).toMatchObject({
      status: 200,
      body: {
        draft: { contextKeys: ['channel', 'member'], turns: [{ message: '我的手机号是 {{PHONE}}，有结果了打给我' }, { message: TARGET_QUESTION }], writtenByModel: false },
        model: 'none',
        errorCode: null,
      },
    })
    expect(JSON.stringify(draft.body)).not.toMatch(/13800138000|M-88104/u)
  })

  it('refuses a viewer the draft, the model\'s draft, and the case, and writes nothing', async () => {
    const viewer = await login('vera')
    await scoring.flywheelStoreAgents.heartbeat('desk', { workerId: 'w1', now: Date.now() })

    const answers = [
      await call('GET', `flywheel/issues/${issue.id}/case-draft?agent=desk`, viewer),
      await call('POST', 'flywheel/issues/case-drafts', viewer, { agentId: 'desk', issueIds: [issue.id] }),
      await call('POST', 'flywheel/issues/cases', viewer, { agentId: 'desk', cases: [{ issueId: issue.id, context: { channel: 'web', member: 'test-member' }, turns: [{ message: TARGET_QUESTION }], expect: { outcome: 'completed' } }] }),
    ]

    expect(answers.map(answer => [answer.status, (answer.body['error'] as { code: string } | undefined)?.code])).toEqual(answers.map(() => [403, 'forbidden']))
    expect(caseFiles()).toEqual([])
    expect(await scoring.flywheelStoreIssues.read('desk', issue.id)).toMatchObject({ status: 'confirmed' })
    expect(await scoring.flywheelStoreIssues.read('desk', issue.id)).not.toHaveProperty('caseDraft')
    expect(audited()).toEqual([])
  })

  it('queues the model\'s draft for the scoring process when an editor asks for it', async () => {
    const editor = await login('eve')
    await scoring.flywheelStoreAgents.heartbeat('desk', { workerId: 'w1', now: Date.now() })

    const asked = await call('POST', 'flywheel/issues/case-drafts', editor, { agentId: 'desk', issueIds: [issue.id] })
    const draft = await call('GET', `flywheel/issues/${issue.id}/case-draft?agent=desk`, editor)

    expect(asked).toEqual({ status: 200, body: { queued: 1 } })
    expect(draft.body).toMatchObject({ model: 'queued', draft: { writtenByModel: false } })
    expect((await scoring.flywheelStoreJobs.counts('desk')).draft).toMatchObject({ queued: 1 })
    expect(audited().at(-1)).toMatchObject({ actor: 'eve', action: 'flywheel.case.draft', agentId: 'desk', queued: 1 })
  })

  it('refuses an editor\'s case that repeats the member the served request carried, whose pattern holds a mobile number, or that names a skill the agent does not have, and writes neither a file nor the value', async () => {
    const editor = await login('eve')
    const requested = { issueId: issue.id, turns: [{ message: TARGET_QUESTION }], expect: { outcome: 'completed' } }
    const auditedBefore = audited().length

    const repeated = await call('POST', 'flywheel/issues/cases', editor, { agentId: 'desk', cases: [{ ...requested, context: { channel: 'web', member: SERVED_CONTEXT.member } }] })
    const pattern = await call('POST', 'flywheel/issues/cases', editor, { agentId: 'desk', cases: [{ ...requested, context: { channel: 'web', member: 'test-member' }, expect: { text: { matches: '报价|13800138000' } } }] })
    const misnamed = await call('POST', 'flywheel/issues/cases', editor, { agentId: 'desk', cases: [{ ...requested, context: { channel: 'web', member: 'test-member' }, expect: { skill: 'quote-lookpu', tools: { called: ['lookup_quote'] } } }] })

    expect(repeated).toEqual({
      status: 200,
      body: {
        cases: [{
          issueId: issue.id, caseId: null, file: null,
          error: 'context.member is the value the logged request carried; give a test value of your own, or name the place in acknowledgedContextPaths once you know it identifies no real person',
          refusal: { code: 'logged_value', paths: ['context.member'] },
        }],
      },
    })
    expect(pattern.body).toMatchObject({ cases: [{ issueId: issue.id, caseId: null, file: null, error: expect.stringContaining('expect.text.matches looks like a real phone') as string }] })
    expect(misnamed.body).toMatchObject({ cases: [{ issueId: issue.id, caseId: null, file: null, refusal: { code: 'unknown_name', field: 'expect.skill', kind: 'skill' } }] })
    expect(caseFiles()).toEqual([])
    expect(audited()).toHaveLength(auditedBefore)
    expect(JSON.stringify(audited())).not.toContain(SERVED_CONTEXT.member)
    expect(await scoring.flywheelStoreIssues.read('desk', issue.id)).toMatchObject({ status: 'confirmed' })
  })

  it('writes the editor\'s case into the agent\'s evals directory with the mobile number taken out, and the eval pages load it without an error', async () => {
    const editor = await login('eve')
    const requested = {
      issueId: issue.id,
      context: { channel: 'web', member: 'test-member' },
      turns: [{ message: FIRST_QUESTION }, { message: TARGET_QUESTION }],
      expect: { skill: 'quote-lookup', tools: { called: ['lookup_quote'] }, outcome: 'completed', text: { excludes: ['13800138000'] } },
    }

    const written = await call('POST', 'flywheel/issues/cases', editor, { agentId: 'desk', cases: [requested] })
    const listed = await call('GET', 'agents/desk/evals/cases', editor)

    caseId = `flywheel-${issue.id.slice(0, 12)}`
    expect(written).toEqual({ status: 200, body: { cases: [{ issueId: issue.id, caseId, file: `evals/${caseId}.yml`, error: null }] } })
    expect(caseFiles()).toEqual([`${caseId}.yml`])
    const text = readFileSync(join(evalsDir, `${caseId}.yml`), 'utf8')
    expect(text).toContain('我的手机号是 {{PHONE}}，有结果了打给我')
    expect(text).not.toMatch(/13800138000|M-88104/u)
    expect(listed).toEqual({
      status: 200,
      body: {
        files: [{
          file: `evals/${caseId}.yml`,
          cases: [{
            id: caseId,
            source: { session_id: sessionId, turn: 2 },
            context: { channel: 'web', member: 'test-member' },
            turns: [
              { message: '我的手机号是 {{PHONE}}，有结果了打给我', expect: {} },
              { message: TARGET_QUESTION, expect: { skill: 'quote-lookup', tools: { called: ['lookup_quote'] }, outcome: 'completed', text: { excludes: ['{{PHONE}}'] } } },
            ],
          }],
        }],
      },
    })
    expect(await scoring.flywheelStoreIssues.read('desk', issue.id)).toMatchObject({ status: 'converted', caseId })
    expect(audited().at(-1)).toMatchObject({ actor: 'eve', action: 'flywheel.case.write', agentId: 'desk', issueId: issue.id, caseId, file: `evals/${caseId}.yml` })
  })

  it('reports a conflict when the case is written again, and leaves the file as it was', async () => {
    const editor = await login('eve')
    const before = readFileSync(join(evalsDir, `${caseId}.yml`))

    const again = await call('POST', 'flywheel/issues/cases', editor, { agentId: 'desk', cases: [{ issueId: issue.id, context: { channel: 'web', member: 'test-member' }, turns: [{ message: '另一个问题' }], expect: { outcome: 'completed' } }] })
    const draft = await call('GET', `flywheel/issues/${issue.id}/case-draft?agent=desk`, editor)

    expect(again.body).toMatchObject({ cases: [{ issueId: issue.id, caseId: null, file: null, error: expect.stringContaining(caseId) as string }] })
    expect(draft).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
    expect(readFileSync(join(evalsDir, `${caseId}.yml`)).equals(before)).toBe(true)
    expect(audited().map(({ actor, action }) => [actor, action])).toEqual([['eve', 'flywheel.case.draft'], ['eve', 'flywheel.case.write']])
  })
})
