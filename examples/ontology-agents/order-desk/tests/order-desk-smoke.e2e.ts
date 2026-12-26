/**
 * The built launcher serves the order desk from `--agents ./examples/ontology-agents
 * --ontology ./examples/ontology`. The agent's behavior is this package's
 * composition test; this proves the installation closure, the serve profile's
 * ontology rows, and the two roots load together from the built artifact: a
 * cancellation waits in the ledger, and the confirm route returns its receipt.
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { postChat } from '@lyteboat/testkit/chat-client'
import { lyteboatLauncher } from '@lyteboat/testkit/process'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'
import { scriptedModelEnv, startScriptedModel, withTitle, type RecordedRequest, type ScriptedModel, type ScriptedReply } from '@lyteboat/testkit/scripted-model'
import { eventTypes, waitForSessionLog } from '@lyteboat/testkit/session-log'

/** The agents root this package lives in and the ontology root beside it, as the two flags name them. */
const AGENTS = fileURLToPath(new URL('../..', import.meta.url))
const ONTOLOGY_ROOT = fileURLToPath(new URL('../../../ontology', import.meta.url))
// The published artifact under plain Node, reached through this package's devDependency on the launcher.
const { startLyteboat } = lyteboatLauncher(createRequire(import.meta.url).resolve('@lyteboat/cli/lib/bin.js'))

function script(request: RecordedRequest): ScriptedReply {
  const submitted = request.calledTools.includes('ontology_execute')
  if (submitted || !request.toolNames.includes('ontology_execute')) return { text: 'ORDER-DESK-SMOKE-OK' }
  return { toolCall: { name: 'ontology_execute', arguments: { mode: 'submit', action: 'order.CancelOrder', subject_id: 'SO-1002', params: { reason: '不想要了' } }, id: 'call-cancel' } }
}

describe('lyteboat serve --agents ./examples/ontology-agents --ontology ./examples/ontology (built bin, scripted model)', () => {
  const scratch = createLyteboatScratch('order-desk-smoke')
  let model: ScriptedModel

  beforeAll(async () => {
    model = await startScriptedModel(withTitle(script), { apiKey: 'mock-key' })
  })

  afterAll(async () => {
    await model.close()
    scratch.remove()
  })

  it('submits a cancellation that waits for its user, and the confirm route returns the receipt', async () => {
    const { home, workspace } = scratch.run('smoke')
    const lyteboat = startLyteboat(['serve', '--agents', AGENTS, '--ontology', ONTOLOGY_ROOT, '--port', '0'], { cwd: workspace, env: { LYTEBOAT_HOME: home, ...scriptedModelEnv(model) } })
    try {
      const chat = (await lyteboat.waitForStdout(/^lyteboat serve: (http:\/\/127\.0\.0\.1:\d+\/chat) /mu, 90_000))[1] ?? ''

      const reply = await postChat(chat, { agent_id: 'order-desk', user_id: 'U001', message: '取消订单 SO-1002' })

      expect(reply).toMatchObject({ status: 200, body: { outcome: 'completed', response: 'ORDER-DESK-SMOKE-OK' } })
      const records = await waitForSessionLog(home, (reply.body as { session_id: string }).session_id, log => eventTypes(log).includes('turn/end'))
      const pending = /"pendingConfirmation":\{"executionId":"([^"]+)"/u.exec(JSON.stringify(records))
      expect(pending, 'the tool result carries the execution that waits for its user').not.toBeNull()

      const confirmed = await fetch(`${chat.replace(/\/chat$/u, '')}/ontology/executions/${pending?.[1] ?? ''}/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ agent_id: 'order-desk', user_id: 'U001' }),
      })
      expect(confirmed.status).toBe(200)
      expect(await confirmed.json()).toMatchObject({ status: 'succeeded', action: 'order.CancelOrder', subject_id: 'SO-1002' })
    } finally {
      const code = await lyteboat.stop('SIGTERM')
      expect(code, lyteboat.output()).toBe(0)
    }
  })
})
