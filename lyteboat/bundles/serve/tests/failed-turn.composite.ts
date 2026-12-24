/**
 * A turn that fails after the loop claimed the message and before the message
 * is logged still answers `/chat`: errored, with the failure, and the session
 * answers its next message. The message is not in the log, so a session whose
 * first message failed records no owner, and `/chat` cannot continue it. A
 * caller that leaves in the same window, while the router's model call is
 * out, cancels the turn, and its message is not answered later.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { postChat, streamChat } from '@lyteboat/testkit/chat-client'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'
import { waitForSessionLog } from '@lyteboat/testkit/session-log'
import { startScriptedModel, withTitle, type RecordedRequest, type ScriptedModel, type ScriptedReply } from '@lyteboat/testkit/scripted-model'
import { fixturePluginRow, serveBaseAgents, type BaseLogRecord, type ServedBaseAgents } from './support/base-agents-serve.ts'

/** Messages whose first routing request never answers. */
const heldRouting = new Set<string>()

const routes = (request: RecordedRequest, message: string): boolean =>
  request.purpose === 'router' && request.lastUser.includes(`<latest_user_input>${message}</latest_user_input>`)

function script(request: RecordedRequest): ScriptedReply | Promise<ScriptedReply> {
  if (request.purpose !== 'router') return { text: 'FAILED-TURN-OK' }
  const held = [...heldRouting].find(message => routes(request, message))
  if (held === undefined) return { text: '{"skill_id": "asset-overview", "reason": "看资产"}' }
  heldRouting.delete(held)
  return new Promise<ScriptedReply>(() => {})
}

const humanTexts = (records: BaseLogRecord[]): (string | undefined)[] => records
  .filter(record => record.type === 'user/message' && (record.data?.['source'] as { kind?: unknown } | undefined)?.kind === 'user')
  .map(record => (record.data?.['content'] as { text: string }[] | undefined)?.[0]?.text)

describe('a turn that ends before its message is logged, in the serve composition (in process, scripted model)', () => {
  const scratch = createLyteboatScratch('failed-turn')
  let model: ScriptedModel
  let served: ServedBaseAgents

  beforeAll(async () => {
    model = await startScriptedModel(withTitle(script), { apiKey: 'mock-key' })
    served = await serveBaseAgents(scratch, model, [fixturePluginRow('failing-pre-assemble.mjs')])
  })

  afterAll(async () => {
    const run = await served.serve.stop()
    await model.close()
    scratch.remove()
    expect(run.code, run.stderr).toBe(0)
  })

  it('answers errored with the failure, and the session answers its next message', async () => {
    const first = await postChat(served.chat, { agent_id: 'minimal', user_id: 'u-base', message: 'hello' })
    const sessionId = (first.body as { session_id: string }).session_id
    const before = model.requests.length

    const failed = await postChat(served.chat, { agent_id: 'minimal', user_id: 'u-base', message: 'fail before logging', message_id: 'm-fail', session_id: sessionId })

    expect(failed).toMatchObject({ status: 200, body: { session_id: sessionId, message_id: 'm-fail', outcome: 'errored', response: '', cards: [], tool_calls: [] } })
    expect((failed.body as { error?: string }).error).toContain('example-failing-pre-assemble: refused the step')
    expect(model.requests.slice(before).filter(request => request.purpose === 'loop')).toEqual([])

    const next = await postChat(served.chat, { agent_id: 'minimal', user_id: 'u-base', message: 'hello again', session_id: sessionId })

    expect(next).toMatchObject({ status: 200, body: { session_id: sessionId, outcome: 'completed', response: 'FAILED-TURN-OK' } })
    const records = await waitForSessionLog<BaseLogRecord>(served.home, sessionId, log => log.filter(record => record.type === 'turn/end').length >= 3)
    expect(humanTexts(records)).toEqual(['hello', 'hello again'])
  })

  it('does not answer the message of a caller that left before its step started', async () => {
    const opened = await postChat(served.chat, { agent_id: 'routed', user_id: 'u-base', message: 'hello' })
    const sessionId = (opened.body as { session_id: string }).session_id
    heldRouting.add('left while routing')
    let leave: (() => void) | undefined

    const left = streamChat(served.chat, { agent_id: 'routed', user_id: 'u-base', message: 'left while routing', session_id: sessionId }, { onFrame: (frame, go) => { if (frame.event === 'run_started') leave = go } })
    await vi.waitFor(() => {
      expect(leave).toBeDefined()
      expect(model.requests.some(request => routes(request, 'left while routing'))).toBe(true)
    })
    leave?.()
    await left
    const next = await postChat(served.chat, { agent_id: 'routed', user_id: 'u-base', message: 'after', session_id: sessionId })

    expect(next).toMatchObject({ status: 200, body: { session_id: sessionId, outcome: 'completed', response: 'FAILED-TURN-OK' } })
    const records = await waitForSessionLog<BaseLogRecord>(served.home, sessionId, log => log.filter(record => record.type === 'turn/end').length >= 3)
    expect(humanTexts(records)).toEqual(['hello', 'after'])
    expect(model.requests.filter(request => routes(request, 'left while routing'))).toHaveLength(1)
  })
})
