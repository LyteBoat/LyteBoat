/**
 * The order desk behind `/chat` (the serve composition in process, scripted
 * model, the ontology rooted at `examples/ontology`): the guide is in the
 * system prompt and the three ontology tools are the agent's only business
 * tools; a buyer lists their own orders and is refused another buyer's; a
 * cancellation waits for the user, the confirm route submits it once and
 * returns the receipt, and a second confirmation submits nothing; an order
 * with a shipped parcel is rejected; the session reopens.
 */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { postChat } from '@lyteboat/testkit/chat-client'
import { LYTEBOAT_SERVE_BUNDLES, startComposition, type RunningComposition } from '@lyteboat/testkit/composition'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'
import { scriptedModelEnv, startScriptedModel, withTitle, type ChatBlock, type RecordedRequest, type ScriptedModel, type ScriptedReply } from '@lyteboat/testkit/scripted-model'
import { waitForSessionLog, type SessionLogRecord } from '@lyteboat/testkit/session-log'
import { reopenRefusal } from '@lyteboat/testkit/session-reopen'

/** The agents root this package lives in, and the ontology root beside it. */
const AGENTS = fileURLToPath(new URL('../..', import.meta.url))
const ONTOLOGY_ROOT = fileURLToPath(new URL('../../../ontology', import.meta.url))

const ONTOLOGY_TOOLS = ['ontology_discover', 'ontology_execute', 'ontology_query']

/** The one tool call the scripted model makes for each thing a user says. */
const PLANS: Record<string, { name: string; arguments: Record<string, unknown> }> = {
  我有哪些订单: { name: 'ontology_query', arguments: { target: 'order.Buyer.orders', subject_id: 'me' } },
  '看看订单 SO-1003': { name: 'ontology_query', arguments: { target: 'order.Order', subject_id: 'SO-1003' } },
  '取消订单 SO-1002': { name: 'ontology_execute', arguments: { mode: 'submit', action: 'order.CancelOrder', subject_id: 'SO-1002', params: { reason: '不想要了' } } },
  '取消订单 SO-1001': { name: 'ontology_execute', arguments: { mode: 'submit', action: 'order.CancelOrder', subject_id: 'SO-1001' } },
}

function orderDeskScript(request: RecordedRequest): ScriptedReply {
  const plan = PLANS[request.latestMessage]
  // A tool result in the last message means the turn's one call is made, so the model answers.
  const hasToolResult = request.body.messages.at(-1)?.content.some(block => block.type === 'tool_result') ?? false
  if (hasToolResult || plan === undefined) return { text: 'ORDER-DESK-OK' }
  return { toolCall: { ...plan, id: `call-${request.body.messages.length}` } }
}

function blockText(block: ChatBlock): string {
  return block.text ?? (Array.isArray(block.content) ? (block.content as ChatBlock[]).map(blockText).join('') : '')
}

/** The latest tool result in a request, as the JSON the model read. */
function lastToolResult(request: RecordedRequest | undefined): Record<string, unknown> {
  const results = request?.body.messages.flatMap(message => message.content.filter(block => block.type === 'tool_result')) ?? []
  return JSON.parse(results.map(blockText).at(-1) ?? '{}') as Record<string, unknown>
}

type LogRecord = SessionLogRecord & { type: string; data?: { [key: string]: unknown } }

describe('order desk behind /chat (in process, scripted model)', () => {
  const scratch = createLyteboatScratch('order-desk-chat')
  let model: ScriptedModel
  let serve: RunningComposition
  let home: string
  let chat: string

  /** Send one message as a user and return the reply with what the model read from its tool call. */
  async function ask(userId: string, message: string, sessionId?: string): Promise<{ sessionId: string; reply: Record<string, unknown>; toolResult: Record<string, unknown> }> {
    const before = model.requests.length
    const answered = await postChat(chat, { agent_id: 'order-desk', user_id: userId, message, ...sessionId === undefined ? {} : { session_id: sessionId } })
    const reply = answered.body as Record<string, unknown>
    const loop = model.requests.slice(before).filter(request => request.purpose === 'loop')
    return { sessionId: String(reply['session_id']), reply, toolResult: lastToolResult(loop.at(-1)) }
  }

  const executionUrl = (executionId: string, decision = ''): string => `${chat.replace(/\/chat$/u, '')}/ontology/executions/${executionId}${decision}`

  async function decide(executionId: string, decision: 'confirm' | 'cancel', userId: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await fetch(executionUrl(executionId, `/${decision}`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent_id: 'order-desk', user_id: userId }) })
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  }

  async function statusOf(executionId: string, userId: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await fetch(`${executionUrl(executionId)}?agent_id=order-desk&user_id=${userId}`)
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  }

  beforeAll(async () => {
    model = await startScriptedModel(withTitle(orderDeskScript), { apiKey: 'mock-key' })
    const run = scratch.run('serve')
    home = run.home
    serve = startComposition({
      bundles: LYTEBOAT_SERVE_BUNDLES,
      // The rows a profile with an ontology adds: the engine rooted at the example domains, and the ledger a submit waits in.
      patches: [{
        insert: [
          { id: 'datasource-sql', name: '@lyteboat/datasource-sql', config: { file: join(run.home, 'db', 'lyteboat.sqlite') } },
          { id: 'ontology-store', name: '@lyteboat/ontology-store' },
          { id: 'ontology-store-runs', name: '@lyteboat/ontology-store/runs' },
          { id: 'ontology', name: '@lyteboat/ontology', config: { root: ONTOLOGY_ROOT } },
        ],
      }],
      args: ['--agents', AGENTS, '--port', '0'],
      cwd: run.workspace,
      home,
      env: scriptedModelEnv(model),
      timeoutMs: 170_000,
    })
    chat = (await serve.waitForStdout(/^lyteboat serve: (http:\/\/\S+\/chat) \(agents: (?:[a-z0-9-]+, )*order-desk(?:, [a-z0-9-]+)*\)$/mu))[1] ?? ''
  })

  afterAll(async () => {
    const run = await serve.stop()
    await model.close()
    scratch.remove()
    expect(run.code, run.stderr).toBe(0)
  })

  it('puts the order catalog and the usage in the system prompt and offers the three ontology tools, none of the agent\'s own', async () => {
    const before = model.requests.length

    await ask('U001', '你好')

    const [request] = model.requests.slice(before).filter(candidate => candidate.purpose === 'loop')
    expect(request?.systemText).toContain('【订单 order】虚构网店的订单领域：订单、包裹、能不能取消、取消订单。')
    expect(request?.systemText).toContain('动作 order.CancelOrder 取消订单（别名：撤单、退单）：取消一笔还没有包裹发货的订单。输入：reason（取消原因，可选）（提交前要用户确认）')
    expect(request?.systemText).toContain('- 办动作用 ontology_execute：先 validate，再 submit。')
    expect(request?.systemText).toContain('# 订单查询')
    expect(request?.toolNames.filter(name => name.startsWith('ontology_')).sort()).toEqual(ONTOLOGY_TOOLS)
    expect(request?.toolNames.filter(name => name.includes('order'))).toEqual([])
  })

  it('lists the orders of the user who asks and refuses another buyer\'s order', async () => {
    const listed = await ask('U001', '我有哪些订单')
    const refused = await ask('U001', '看看订单 SO-1003', listed.sessionId)
    const asOwner = await ask('U002', '看看订单 SO-1003')

    expect(listed.reply).toMatchObject({ outcome: 'completed', tool_calls: [{ name: 'ontology_query', arguments: { target: 'order.Buyer.orders', subject_id: 'me' } }] })
    expect(listed.toolResult).toMatchObject({ target: 'order.Buyer.orders', subject_id: 'me', status: 'found' })
    expect((listed.toolResult['value'] as { id: string }[]).map(order => order.id)).toEqual(['SO-1001', 'SO-1002', 'SO-1004', 'SO-1005'])
    expect(refused.toolResult).toMatchObject({ status: 'forbidden', reason: '不能看别人的订单', next: '当前用户不能看这个对象。把 reason 告诉用户，不换别的入口再查。' })
    expect(asOwner.toolResult).toMatchObject({ status: 'found', value: { id: 'SO-1003', item: '无线键盘', status: '已签收' } })
    const records = await waitForSessionLog<LogRecord>(home, listed.sessionId, log => log.filter(record => record.type === 'turn/end').length >= 2)
    expect(reopenRefusal(records)).toBeUndefined()
  })

  it('a cancellation waits for its user; the confirm route submits it once and returns the receipt', async () => {
    const submitted = await ask('U001', '取消订单 SO-1002')
    const executionId = String(submitted.toolResult['execution_id'])

    expect(submitted.toolResult).toMatchObject({ action: 'order.CancelOrder', subject_id: 'SO-1002', status: 'pending_confirmation', needs_confirmation: true, receipt: null, notices: ['取消以后货款原路退回，一般三个工作日到账'] })
    const records = await waitForSessionLog<LogRecord>(home, submitted.sessionId, log => log.some(record => record.type === 'turn/end'))
    const toolResult = records.find(record => record.type === 'tool/result')
    expect(toolResult?.data?.['meta']).toMatchObject({
      lyteboat: { pendingConfirmation: { executionId, action: 'order.CancelOrder', actionLabel: '取消订单', subjectId: 'SO-1002', params: { reason: '不想要了' }, notices: ['取消以后货款原路退回，一般三个工作日到账'] } },
    })
    expect(reopenRefusal(records)).toBeUndefined()

    expect(await statusOf(executionId, 'U001')).toMatchObject({ status: 200, body: { status: 'pending_confirmation' } })
    expect((await decide(executionId, 'confirm', 'U002')).status).toBe(404)
    const confirmed = await decide(executionId, 'confirm', 'U001')
    const confirmedAgain = await decide(executionId, 'confirm', 'U001')
    const cancelledLate = await decide(executionId, 'cancel', 'U001')

    const receipt = { ref: 'CANCEL-SO-1002', summary: '订单 SO-1002 已取消，取消单号 CANCEL-SO-1002', changes: ['订单 SO-1002 的状态改为已取消'] }
    expect(confirmed).toMatchObject({ status: 200, body: { status: 'succeeded', needs_confirmation: false, execution_id: executionId, receipt } })
    expect(confirmedAgain).toMatchObject({ status: 200, body: { status: 'succeeded', receipt } })
    expect(cancelledLate).toMatchObject({ status: 200, body: { status: 'succeeded', receipt } })
    expect(await statusOf(executionId, 'U001')).toMatchObject({ status: 200, body: { status: 'succeeded', receipt } })
    expect((await statusOf(executionId, 'U002')).status).toBe(404)
  })

  it('a cancellation the user calls off is cancelled and cannot be confirmed afterwards', async () => {
    const submitted = await ask('U001', '取消订单 SO-1002')
    const executionId = String(submitted.toolResult['execution_id'])

    const cancelled = await decide(executionId, 'cancel', 'U001')
    const confirmedLate = await decide(executionId, 'confirm', 'U001')

    expect(submitted.toolResult).toMatchObject({ status: 'pending_confirmation' })
    expect(cancelled).toMatchObject({ status: 200, body: { status: 'cancelled', receipt: null } })
    expect(confirmedLate).toMatchObject({ status: 200, body: { status: 'cancelled', receipt: null } })
  })

  it('an order with a shipped parcel is rejected and leaves nothing to confirm', async () => {
    const submitted = await ask('U001', '取消订单 SO-1001')

    expect(submitted.toolResult).toMatchObject({ status: 'rejected', reason: '包裹 PK-5001 已发货', execution_id: '', next: '不能办。把 reason 告诉用户，不提交。' })
    const records = await waitForSessionLog<LogRecord>(home, submitted.sessionId, log => log.some(record => record.type === 'turn/end'))
    expect(records.find(record => record.type === 'tool/result')?.data?.['meta']).not.toHaveProperty('lyteboat.pendingConfirmation')
  })
})
