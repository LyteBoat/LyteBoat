/**
 * The `ontology` service on the unit host: an agent that declares domains
 * gets the catalog and the three tools, a submit waits in the ledger for its
 * user, and the confirm entry submits it once.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import LyteboatDistroService from '@lyteboat/distro'
import OntologyService from '@lyteboat/ontology'
import type { Config as OntologyServiceConfig } from '@lyteboat/ontology'
import OntologyStoreService from '@lyteboat/ontology-store'
import OntologyStoreRunsService from '@lyteboat/ontology-store/runs'
import RequestContextService from '@lyteboat/request-context'
import { MockAdapter, createLyteboatUnitHost, followUpAndWait as send, textResponse, toolCallResponse } from '@lyteboat/testkit'
import { lyteboatTempDir } from '@lyteboat/testkit/scratch'
import ToolPolicyService from '@lyteboat/tool-policy'
import { OntologyLoadRefused } from '../src/ontology-compiler.ts'

const ROOTS = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ontology-roots')
const LIBRARY_ROOT = join(ROOTS, 'library')
const READER = { kind: 'user' as const, id: 'u1' }

async function ontologyHost(adapter: MockAdapter, ontologyConfig: OntologyServiceConfig, hostParts: { store?: boolean } = {}): Promise<Context> {
  const ctx = await createLyteboatUnitHost(adapter)
  await ctx.plugin(LyteboatDistroService)
  await ctx.plugin(ToolPolicyService)
  await ctx.plugin(RequestContextService)
  if (hostParts.store === true) {
    await ctx.plugin(DatasourceSqlService, { file: join(lyteboatTempDir('ontology-service'), 'db', 'lyteboat.sqlite') })
    await ctx.plugin(OntologyStoreService)
    await ctx.plugin(OntologyStoreRunsService)
  }
  await ctx.plugin(OntologyService, ontologyConfig)
  return ctx
}

function toolResults(agent: Agent): SessionEvent<'tool/result'>[] {
  return agent.session.snapshotEvents().filter((event): event is SessionEvent<'tool/result'> => event.type === 'tool/result')
}

/** The JSON the model read for the latest tool result. */
function latestResultForModel(agent: Agent): Record<string, unknown> {
  const content = toolResults(agent).at(-1)?.data.message.content ?? []
  const [block] = content
  return block?.type === 'text' ? JSON.parse(block.text) as Record<string, unknown> : {}
}

const submitRenewal = (loanId: string): object => ({ mode: 'submit', action: 'library.RenewLoan', subject_id: loanId, params: { days: 7 } })

test('an agent that declares a domain gets the catalog in its system prompt and the three tools', async () => {
  const adapter = new MockAdapter([textResponse('好的')])
  const ctx = await ontologyHost(adapter, { root: LIBRARY_ROOT })
  ctx.ontology.declare({ agentId: 'librarian', domains: ['library'] })
  const agent = await ctx.agentLoop.create(SessionId('catalog'), { provider: 'mock', model: 'mock' })

  await send(agent, '你好')

  const [request] = adapter.requests
  expect((request?.tools ?? []).map(tool => tool.name).sort()).toEqual(['ontology_discover', 'ontology_execute', 'ontology_query'])
  const system = JSON.stringify(request?.messages[0])
  expect(system).toContain('图书馆')
  expect(system).toContain('library.RenewLoan')
  expect(ctx.ontology.agents()).toEqual([{ agentId: 'librarian', domains: ['library'] }])
})

test('a submit waits in the ledger for its user, and the confirm entry submits it once', async () => {
  const adapter = new MockAdapter([toolCallResponse('call-1', 'ontology_execute', submitRenewal('L1')), textResponse('请确认')])
  const ctx = await ontologyHost(adapter, { root: LIBRARY_ROOT }, { store: true })
  ctx.ontology.declare({ agentId: 'librarian', domains: ['library'] })
  const agent = await ctx.agentLoop.create(SessionId('renewal'), { provider: 'mock', model: 'mock' })

  await send(agent, ctx.requestContext.message('帮我续借 L1', { requestId: 'r-1', owner: READER }))

  const submitted = latestResultForModel(agent)
  expect(submitted).toMatchObject({ action: 'library.RenewLoan', subject_id: 'L1', status: 'pending_confirmation' })
  const executionId = String(submitted['execution_id'])
  expect(toolResults(agent).at(-1)?.data.meta).toMatchObject({
    lyteboat: { pendingConfirmation: { executionId, action: 'library.RenewLoan', actionLabel: '续借', subjectId: 'L1', params: { days: 7 } } },
  })

  const executions = ctx.ontology.executionsOf('librarian')
  const confirmed = await executions?.confirm(executionId, 'u1')
  expect(confirmed).toMatchObject({ status: 'succeeded', receipt: { summary: '借阅 L1 已续借' } })
  const receiptRef = confirmed?.receipt?.ref
  expect(receiptRef).toMatch(/^RENEW-L1-/u)
  // A second confirmation reads the execution as it stands; the gateway is not called again.
  expect(await executions?.confirm(executionId, 'u1')).toMatchObject({ status: 'succeeded', receipt: { ref: receiptRef } })
  expect(await executions?.status(executionId, 'someone-else')).toMatchObject({ status: 'invalid' })
})

test('a submit the required rule rejects leaves nothing to confirm', async () => {
  const adapter = new MockAdapter([toolCallResponse('call-1', 'ontology_execute', submitRenewal('L-LATE')), textResponse('续不了')])
  const ctx = await ontologyHost(adapter, { root: LIBRARY_ROOT }, { store: true })
  ctx.ontology.declare({ agentId: 'librarian', domains: ['library'] })
  const agent = await ctx.agentLoop.create(SessionId('late'), { provider: 'mock', model: 'mock' })

  await send(agent, ctx.requestContext.message('帮我续借 L-LATE', { requestId: 'r-1', owner: READER }))

  expect(latestResultForModel(agent)).toMatchObject({ status: 'rejected', reason: '已逾期 5 天', execution_id: '' })
  expect(toolResults(agent).at(-1)?.data.meta).not.toHaveProperty('lyteboat.pendingConfirmation')
})

test('without the execution ledger an agent validates and a submit answers disabled', async () => {
  const adapter = new MockAdapter([
    toolCallResponse('call-1', 'ontology_execute', { ...submitRenewal('L1'), mode: 'validate' }),
    toolCallResponse('call-2', 'ontology_execute', submitRenewal('L1')),
    textResponse('办不了'),
  ])
  const ctx = await ontologyHost(adapter, { root: LIBRARY_ROOT })
  ctx.ontology.declare({ agentId: 'librarian', domains: ['library'] })
  const agent = await ctx.agentLoop.create(SessionId('no-ledger'), { provider: 'mock', model: 'mock' })

  await send(agent, ctx.requestContext.message('帮我续借 L1', { requestId: 'r-1', owner: READER }))

  const [validated, submitted] = toolResults(agent).map((result) => {
    const [block] = result.data.message.content
    return block?.type === 'text' ? JSON.parse(block.text) as Record<string, unknown> : {}
  })
  expect(validated).toMatchObject({ mode: 'validate', status: 'valid' })
  expect(submitted).toMatchObject({ mode: 'submit', status: 'disabled' })
})

test('the query tool reads an object for its owner and refuses another user', async () => {
  const readLoan = { target: 'library.Loan', subject_id: 'L1' }
  const adapter = new MockAdapter([toolCallResponse('call-1', 'ontology_query', readLoan), textResponse('查到了'), toolCallResponse('call-2', 'ontology_query', readLoan), textResponse('看不了')])
  const ctx = await ontologyHost(adapter, { root: LIBRARY_ROOT })
  ctx.ontology.declare({ agentId: 'librarian', domains: ['library'] })
  const owner = await ctx.agentLoop.create(SessionId('owner'), { provider: 'mock', model: 'mock' })
  await send(owner, ctx.requestContext.message('看看 L1', { requestId: 'r-1', owner: READER }))
  expect(latestResultForModel(owner)).toMatchObject({ target: 'library.Loan', subject_id: 'L1', status: 'found' })

  const stranger = await ctx.agentLoop.create(SessionId('stranger'), { provider: 'mock', model: 'mock' })
  await send(stranger, ctx.requestContext.message('看看 L1', { requestId: 'r-2', owner: { kind: 'user', id: 'u2' } }))
  expect(latestResultForModel(stranger)).toMatchObject({ status: 'forbidden', reason: '不能看别人的借阅' })
})

test('the discover tool finds an entry by business words', async () => {
  const adapter = new MockAdapter([toolCallResponse('call-1', 'ontology_discover', { query: '续借' }), textResponse('找到了')])
  const ctx = await ontologyHost(adapter, { root: LIBRARY_ROOT })
  ctx.ontology.declare({ agentId: 'librarian', domains: ['library'] })
  const agent = await ctx.agentLoop.create(SessionId('discover'), { provider: 'mock', model: 'mock' })

  await send(agent, '怎么续借')

  const found = latestResultForModel(agent)
  expect(found).toMatchObject({ status: 'found', query: '续借' })
  expect(found['hits']).toEqual([
    { node: { node_id: 'library.RenewLoan', kind: 'action', label: '续借', description: '把一次借阅再延一个借期。' }, aliases: [], match: 'exact_name', matched_text: '续借' },
    { node: { node_id: 'library.loan_not_overdue', kind: 'rule', label: '没有逾期', description: '逾期的借阅不能续借。' }, aliases: [], match: 'all_words_in_text', matched_text: '续借' },
  ])
  // The model has no use for the knowledge sources, so its text leaves them out.
  expect(found).not.toHaveProperty('knowledge_sources')
})

test('declare fails loud for a domain the ontology does not have, and when no ontology is loaded', async () => {
  const loaded = await ontologyHost(new MockAdapter([]), { root: LIBRARY_ROOT })
  expect(() => loaded.ontology.declare({ agentId: 'librarian', domains: ['archive'] })).toThrow('archive')
  expect(() => loaded.ontology.declare({ agentId: 'librarian', domains: [] })).toThrow('empty list of ontology domains')
  expect(loaded.ontology.executionsOf('librarian')).toBeUndefined()

  const unloaded = await ontologyHost(new MockAdapter([]), {})
  expect(unloaded.ontology.isLoaded).toBe(false)
  expect(unloaded.ontology.issues()).toEqual([])
  expect(() => unloaded.ontology.declare({ agentId: 'librarian', domains: ['library'] })).toThrow('no ontology is loaded')
})

test('an ontology with errors keeps its findings under onError report and gives no agent its domains', async () => {
  const ctx = await ontologyHost(new MockAdapter([]), { root: join(ROOTS, 'impure'), onError: 'report' })

  expect(ctx.ontology.issues().filter(issue => issue.severity === 'error').map(issue => issue.code)).toEqual(['E007', 'E007'])
  expect(ctx.ontology.search('工单').map(hit => hit.node.nodeId)).toContain('desk.Ticket')
  expect(() => ctx.ontology.declare({ agentId: 'desk', domains: ['desk'] })).toThrow(OntologyLoadRefused)
})
