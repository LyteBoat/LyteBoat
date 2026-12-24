/**
 * The Studio API on the unit host over a real listener, as its specs call it.
 * The agent catalog, inspector, and session index, the services they read (a
 * JSONL session store), the web server, and studioAuth are mounted, not
 * stubbed; only the credentials service is a table.
 */
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model'
import AgentPresetRegistry from '@deepseek-ai/dsh-agent-preset-registry'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import AgentCatalogService from '@lyteboat/agent-catalog'
import AgentInspectorService from '@lyteboat/agent-inspector'
import LyteboatDistroService from '@lyteboat/distro'
import EvalRecordsService from '@lyteboat/eval-runner/records'
import ModelSideCallService from '@lyteboat/model-side-call'
import SessionIndexService from '@lyteboat/session-index'
import SkillRouterService from '@lyteboat/skill-router'
import StudioApiRoutes, { type StudioApiConfig } from '@lyteboat/studio-api'
import StudioAuthService from '@lyteboat/studio-auth'
import { setStudioAccount, setStudioGrant } from '@lyteboat/studio-auth/accounts'
import { MockAdapter, createLyteboatUnitHost } from '@lyteboat/testkit'
import { lyteboatTempDir } from '@lyteboat/testkit/scratch'
import ToolPolicyService from '@lyteboat/tool-policy'
import TurnMetricsReaderService from '@lyteboat/turn-metrics/reader'
import TurnOutcomeService from '@lyteboat/turn-outcome'

/** A Studio API over a real listener, with where its agents, metrics, and accounts live. */
export interface StudioFixture {
  ctx: Context
  root: string
  studioDir: string
  agentsDir: string
  metricsDir: string
  call(method: string, path: string, options?: { token?: string; body?: unknown; host?: string; contentType?: string; ifMatch?: string }): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: unknown }>
  login(username: string, password: string): Promise<string>
}

function writeAgent(agentsDir: string, id: string, manifest: string): void {
  mkdirSync(join(agentsDir, id), { recursive: true })
  writeFileSync(join(agentsDir, id, 'agent.cordis.yml'), '[]\n')
  writeFileSync(join(agentsDir, id, 'agent.yml'), manifest)
}

const workspaceAgent = fileURLToPath(new URL('./fixtures/workspace/ledger', import.meta.url))
const repositoryModules = fileURLToPath(new URL('../../../../node_modules', import.meta.url))

/**
 * Start the Studio API with two agents without skills or tools (`alpha`, `beta`), an admin `root`, and a viewer `vera`.
 * @param setup - `workspace` adds a copy of the `ledger` agent, which has skills and tools; `home` makes the fixture's root the lyteboat home.
 */
export async function studioFixture(config: StudioApiConfig = {}, setup: { workspace?: boolean; home?: boolean } = {}): Promise<StudioFixture> {
  const root = lyteboatTempDir('studio-api')
  // An eval process runs in the Studio's lyteboat home, where the records read its runs.
  if (setup.home === true) vi.stubEnv('DSH_HOME', root)
  const studioDir = join(root, 'studio')
  const agentsDir = join(root, 'agents')
  const metricsDir = join(root, 'run-metrics')
  writeAgent(agentsDir, 'alpha', 'name: Alpha\ndescription: the first agent\nversion: "1.0.0"\n')
  writeAgent(agentsDir, 'beta', 'version: "0.2.0"\n')
  if (setup.workspace === true) {
    // A copy the hot-fix may rewrite; its row resolves dsh's packages from the repository.
    cpSync(workspaceAgent, join(agentsDir, 'ledger'), { recursive: true })
    symlinkSync(repositoryModules, join(root, 'node_modules'))
  }
  setStudioAccount(studioDir, 'root', { password: 'pw-root', displayName: 'Root' })
  setStudioGrant(studioDir, 'root', 'admin', 'cli')
  setStudioAccount(studioDir, 'vera', { password: 'pw-vera' })
  setStudioGrant(studioDir, 'vera', 'viewer', 'cli')
  const ctx = await createLyteboatUnitHost(new MockAdapter([]))
  // The registry mounts an agent's rows through a Loader tree of its own.
  await ctx.plugin(Loader)
  ctx.provide('credentials', { resolve: () => Promise.resolve(undefined) } as never)
  await ctx.plugin(SkillRegistry)
  await ctx.plugin(LyteboatDistroService)
  await ctx.plugin(ToolPolicyService)
  await ctx.plugin(ModelSideCallService)
  await ctx.plugin(SkillRouterService, {})
  await ctx.plugin(AgentPresetRegistry, { default: 'none' })
  await ctx.plugin(AgentDefaultModelConfig, { provider: 'deepseek-official', model: 'deepseek-flash' })
  await ctx.plugin(AgentCatalogService, { roots: [agentsDir], strict: false, workdirsDir: join(root, 'workdirs') })
  await ctx.plugin(AgentInspectorService)
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, 'sessions') })
  await ctx.plugin(TurnOutcomeService)
  await ctx.plugin(SessionIndexService)
  await ctx.plugin(TurnMetricsReaderService, { dir: metricsDir })
  await ctx.plugin(EvalRecordsService, { dir: join(root, 'evals') })
  await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(StudioAuthService, { dir: studioDir })
  await ctx.plugin(StudioApiRoutes, { dir: studioDir, agentRoots: [agentsDir], ...config })
  await ctx.agentCatalog.whenReady()
  const call: StudioFixture['call'] = (method, path, options = {}) => new Promise((resolve, reject) => {
    const payload = options.body === undefined ? undefined : typeof options.body === 'string' ? options.body : JSON.stringify(options.body)
    const request = httpRequest({
      host: '127.0.0.1',
      port: ctx.webServer.port,
      method,
      path: `/api/studio/${path}`,
      headers: {
        host: options.host ?? `127.0.0.1:${String(ctx.webServer.port)}`,
        ...options.token === undefined ? {} : { authorization: `Bearer ${options.token}` },
        ...options.ifMatch === undefined ? {} : { 'if-match': options.ifMatch },
        ...payload === undefined ? {} : { 'content-type': options.contentType ?? 'application/json' },
      },
    }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => { resolve({ status: response.statusCode ?? 0, headers: response.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown }) })
    })
    request.on('error', reject)
    request.end(payload)
  })
  const login = async (username: string, password: string): Promise<string> => {
    const answer = await call('POST', 'auth/login', { body: { username, password } })
    return (answer.body as { token: string }).token
  }
  return { ctx, root, studioDir, agentsDir, metricsDir, call, login }
}

/** One stored turn of `alpha`, as serve would write it: the human message with its request, then the turn's end. */
export async function storeStudioSession(studio: StudioFixture, id: string, text: string, owner: string, reason: 'completed' | 'aborted' = 'completed'): Promise<void> {
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'step/start', data: { turn: 1, step: 1 } },
    { type: 'user/message', data: createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user', lyteboatRequest: { owner: { kind: 'user', id: owner }, traceId: `t-${id}` } } }), surfaceOp: 'append' },
    { type: 'step/end', data: { turn: 1, step: 1 } },
    { type: 'turn/end', data: { turn: 1, reason: reason === 'aborted' ? { kind: 'aborted', reason: { kind: 'legacy' } } : { kind: reason } } },
  ].map((event, seq) => ({ ...event, seq: SessionSeq(seq), time: 1_000 + seq }) as unknown as SessionEvent)
  const cwd = studio.ctx.agentCatalog.get('alpha')?.workdir
  const handle = await studio.ctx.sessionPersistence.create({ version: SESSION_FORMAT_VERSION, id: SessionId(id), createdAt: 1_000, ...cwd === undefined ? {} : { cwd }, isSeeded: false })
  await handle.append(events)
  await handle.close()
}
