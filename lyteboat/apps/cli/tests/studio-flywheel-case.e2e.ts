/**
 * From a turn serve answered to an eval case `lyteboat eval` runs, on the
 * built launcher, each step a process of its own on one home: serve answers a
 * question that holds a mobile number and carries a customer in its request
 * context, the scoring process judges the deep review an operator starts in
 * the Studio, the operator confirms the turn and writes its eval case, and
 * `lyteboat eval` then runs that case from the agent's own directory against
 * the scripted model. The file holds the number's placeholder, never the
 * number, and a test customer, never the one the request carried: a case
 * that repeats the request's own customer is refused while nobody
 * acknowledged the field.
 */
import { cpSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FLYWHEEL_GENERAL_CAPABILITY } from '@lyteboat/contracts/flywheel'
import { postChat } from '@lyteboat/testkit/chat-client'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'
import { scriptedModelEnv, startScriptedModel, withTitle, type RecordedRequest, type ScriptedModel } from '@lyteboat/testkit/scripted-model'
import { runLyteboat, startLyteboat } from './support/lyteboat-process.ts'

const AGENTS = fileURLToPath(new URL('./fixtures/agents', import.meta.url))
const WORKSPACE_MODULES = fileURLToPath(new URL('../../../../node_modules', import.meta.url))

/** Short waits for the worker, so the smoke sees a scan and a poll within a second. */
const FAST_WORKER_PATCH = fileURLToPath(new URL('./fixtures/flywheel-fast.patch.yml', import.meta.url))

const QUESTION = 'hello, call 13800138000 back'

/** The customer the served request carries, and the one the case is written with. */
const LIVE_CUSTOMER = 'customer-88104'
const TEST_CUSTOMER = 'test-customer-1'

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

describe('from a served turn to an eval case (built bin, scripted model)', () => {
  const scratch = createLyteboatScratch('studio-flywheel-case-smoke')
  let model: ScriptedModel

  beforeAll(async () => {
    model = await startScriptedModel(withTitle((request: RecordedRequest) => ({ text: request.purpose === 'judge' ? judging(request) : 'SMOKE-OK' })), { apiKey: 'mock-key' })
  })

  afterAll(async () => {
    await model.close()
    scratch.remove()
  })

  it('writes a confirmed issue\'s case through the Studio, and lyteboat eval runs it from the agent\'s directory', async () => {
    const { home, workspace } = scratch.run('case')
    const env = { LYTEBOAT_HOME: home, ...scriptedModelEnv(model) }
    // The case file is written into the agent's directory, so the agent is a copy; its row resolves dsh's packages from the repository.
    const agents = join(scratch.root, 'agents')
    cpSync(join(AGENTS, 'echo'), join(agents, 'echo'), { recursive: true })
    symlinkSync(WORKSPACE_MODULES, join(scratch.root, 'node_modules'))
    await runLyteboat(['studio', 'account', 'add', 'root', '--role', 'admin'], { cwd: workspace, env, input: 'pw\n' })
    const flywheel = startLyteboat(['flywheel', '--patch', FAST_WORKER_PATCH, '--agents', agents, '--model', 'deepseek-official/deepseek-flash'], { cwd: workspace, env })
    const serve = startLyteboat(['serve', '--agents', agents, '--port', '0'], { cwd: workspace, env })
    const studio = startLyteboat(['studio', '--agents', agents, '--port', '0'], { cwd: workspace, env })
    let caseId = ''
    try {
      await flywheel.waitForStdout(/^lyteboat flywheel: scoring echo \(deepseek-official\/deepseek-flash\)$/mu, 90_000)
      const chat = (await serve.waitForStdout(/^lyteboat serve: (http:\/\/127\.0\.0\.1:\d+\/chat) /mu, 90_000))[1] ?? ''
      const origin = (await studio.waitForStdout(/lyteboat studio: (http:\/\/127\.0\.0\.1:\d+)\/studio\/ \(internal sign-in\)/u, 90_000))[1] ?? ''
      const login = await fetch(`${origin}/api/studio/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'root', password: 'pw' }) })
      const headers = { authorization: `Bearer ${(await login.json() as { token: string }).token}`, 'content-type': 'application/json' }
      const studioGet = async <Answer>(path: string): Promise<Answer> => await (await fetch(`${origin}/api/studio/${path}`, { headers })).json() as Answer
      const studioPost = async <Answer>(path: string, body: unknown): Promise<{ status: number; body: Answer }> => {
        const response = await fetch(`${origin}/api/studio/${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
        return { status: response.status, body: await response.json() as Answer }
      }

      const reply = await postChat(chat, { agent_id: 'echo', user_id: 'u-1', message: QUESTION, context: { customer: LIVE_CUSTOMER } })
      const sessionId = (reply.body as { session_id: string }).session_id
      // The Studio takes a review once the scoring process serves the agent and the session's log holds the turn.
      const review = await vi.waitFor(async () => {
        const started = await studioPost<{ reviewId: string }>('flywheel/reviews', { agentId: 'echo', turns: [{ sessionId, turn: 1 }] })
        expect(started.status, JSON.stringify(started.body)).toBe(200)
        return started.body
      }, { timeout: 90_000, interval: 500 })
      const issue = await vi.waitFor(async () => {
        const { turns } = await studioGet<{ turns: { id: string; judgeStatus: string }[] }>(`flywheel/reviews/${review.reviewId}/turns?agent=echo`)
        expect(turns.map(turn => turn.judgeStatus)).toEqual(['done'])
        return turns[0]
      }, { timeout: 90_000, interval: 500 })
      const issueId = issue?.id ?? ''
      const confirmed = await studioPost<{ status: string }>(`flywheel/issues/${issueId}/confirm`, { agentId: 'echo', state: 'confirmed' })
      const draft = await studioGet<{ draft: { contextKeys: string[]; turns: { message: string }[] } }>(`flywheel/issues/${issueId}/case-draft?agent=echo`)

      const writeCase = (customer: string): Promise<{ status: number; body: { cases: { caseId: string | null; file: string | null; error: string | null; refusal?: { code: string; paths?: string[] } }[] } }> => studioPost('flywheel/issues/cases', {
        agentId: 'echo',
        cases: [{ issueId, context: { customer }, turns: [{ message: QUESTION }], expect: { outcome: 'completed', text: { includes: ['SMOKE-OK'] } } }],
      })

      const repeated = await writeCase(LIVE_CUSTOMER)
      const written = await writeCase(TEST_CUSTOMER)

      expect(confirmed).toMatchObject({ status: 200, body: { status: 'confirmed' } })
      expect(draft.draft).toMatchObject({ contextKeys: ['customer'], turns: [{ message: 'hello, call {{PHONE}} back' }] })
      expect(JSON.stringify(draft)).not.toContain(LIVE_CUSTOMER)
      expect(repeated).toMatchObject({ status: 200, body: { cases: [{ issueId, caseId: null, file: null, error: expect.stringContaining('context.customer is the value the logged request carried') as string, refusal: { code: 'logged_value', paths: ['context.customer'] } }] } })
      caseId = `flywheel-${issueId.slice(0, 12)}`
      expect(written).toEqual({ status: 200, body: { cases: [{ issueId, caseId, file: `evals/${caseId}.yml`, error: null }] } })
    } finally {
      const codes = [await studio.stop('SIGTERM'), await flywheel.stop('SIGTERM'), await serve.stop('SIGTERM')]
      expect(codes, `${studio.output()}\n${flywheel.output()}\n${serve.output()}`).toEqual([0, 0, 0])
    }
    const file = readFileSync(join(agents, 'echo', 'evals', `${caseId}.yml`), 'utf8')
    expect(file).toContain('hello, call {{PHONE}} back')
    expect(file).toContain(TEST_CUSTOMER)
    expect(file).not.toContain('13800138000')
    expect(file).not.toContain(LIVE_CUSTOMER)

    const run = await runLyteboat(['eval', '--agents', agents, '--agent', 'echo', '--case', caseId], { cwd: workspace, env })

    expect(run.code, run.stderr).toBe(0)
    expect(run.stdout).toContain(`✓ ${caseId} (1 turn)`)
    expect(run.stdout).toContain('lyteboat eval: 1/1 cases passed')
  })
})
