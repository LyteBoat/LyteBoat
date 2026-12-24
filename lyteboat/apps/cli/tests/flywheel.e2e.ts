/**
 * `lyteboat flywheel` on the built launcher: before any scoring process ran,
 * `status` reports the missing database (exit 1) and `db export` prints the
 * tables' DDL; the scoring process then runs beside `lyteboat serve`, each a
 * process of its own on one home, scores the turn serve answers, and stops
 * cleanly on SIGTERM.
 */
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { LyteboatFlywheelStatus } from '@lyteboat/contracts/cli'
import { FLYWHEEL_GENERAL_CAPABILITY } from '@lyteboat/contracts/flywheel'
import { postChat } from '@lyteboat/testkit/chat-client'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'
import { scriptedModelEnv, startScriptedModel, withTitle, type RecordedRequest, type ScriptedModel } from '@lyteboat/testkit/scripted-model'
import { runLyteboat, startLyteboat } from './support/lyteboat-process.ts'

const AGENTS = fileURLToPath(new URL('./fixtures/agents', import.meta.url))

/** Short waits for the worker, so the smoke sees a scan and a poll within a second. */
const FAST_WORKER_PATCH = fileURLToPath(new URL('./fixtures/flywheel-fast.patch.yml', import.meta.url))

/** What the judge answers: the echo agent has no skill, so the turn is scored under the general capability every agent has. */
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

describe('lyteboat flywheel (built bin, scripted model)', () => {
  const scratch = createLyteboatScratch('flywheel-smoke')
  let model: ScriptedModel

  beforeAll(async () => {
    model = await startScriptedModel(withTitle((request: RecordedRequest) => ({ text: request.purpose === 'judge' ? judging(request) : 'FLYWHEEL-SMOKE-OK' })), { apiKey: 'mock-key' })
  })

  afterAll(async () => {
    await model.close()
    scratch.remove()
  })

  it('reports a missing database and prints the DDL before any scoring process ran', async () => {
    const { home, workspace } = scratch.run('fresh')
    const env = { LYTEBOAT_HOME: home }

    const status = await runLyteboat(['flywheel', 'status'], { cwd: workspace, env })
    const ddl = await runLyteboat(['flywheel', 'db', 'export'], { cwd: workspace, env })

    expect(status.code).toBe(1)
    expect(status.stdout).toContain('the database is not usable (missing)')
    expect(ddl.code, ddl.stderr).toBe(0)
    expect(ddl.stdout).toContain('create table if not exists "flywheel_turn_evaluations"')
  })

  it('scores the turn serve answers while both run on one home, and stops cleanly on SIGTERM', async () => {
    const { home, workspace } = scratch.run('scoring')
    const env = { LYTEBOAT_HOME: home, ...scriptedModelEnv(model) }
    const flywheel = startLyteboat(['flywheel', '--patch', FAST_WORKER_PATCH, '--agents', AGENTS, '--model', 'deepseek-official/deepseek-flash'], { cwd: workspace, env })
    const serve = startLyteboat(['serve', '--agents', AGENTS, '--port', '0'], { cwd: workspace, env })
    try {
      await flywheel.waitForStdout(/^lyteboat flywheel: scoring echo \(deepseek-official\/deepseek-flash\)$/mu, 90_000)
      const chat = (await serve.waitForStdout(/^lyteboat serve: (http:\/\/127\.0\.0\.1:\d+\/chat) /mu, 90_000))[1] ?? ''
      const known = async (): Promise<LyteboatFlywheelStatus> => JSON.parse((await runLyteboat(['flywheel', 'status', '--result', 'json'], { cwd: workspace, env })).stdout) as LyteboatFlywheelStatus
      await vi.waitFor(async () => { expect((await known()).agents.map(agent => agent.agentId)).toEqual(['echo']) }, { timeout: 60_000, interval: 500 })

      const reply = await postChat(chat, { agent_id: 'echo', user_id: 'u-1', message: 'hello' })

      expect(reply).toMatchObject({ status: 200, body: { outcome: 'completed' } })
      await vi.waitFor(async () => { expect((await known()).jobs?.evaluate).toMatchObject({ done: 1, failed: 0 }) }, { timeout: 90_000, interval: 500 })
      expect(model.requests.filter(request => request.purpose === 'judge')).toHaveLength(1)
    } finally {
      const codes = [await flywheel.stop('SIGTERM'), await serve.stop('SIGTERM')]
      expect(codes, `${flywheel.output()}\n${serve.output()}`).toEqual([0, 0])
    }
  })
})
