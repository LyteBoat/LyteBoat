/**
 * The three ontology execution routes as chat-api reads them: which route a
 * request target names, who calls it, and how the engine's result or its
 * absence is answered.
 */
import { describe, expect, it } from 'vitest'
import type { OntologyExecutionResult } from '@lyteboat/contracts/ontology'
import type { OntologyAgentExecutions } from '@lyteboat/ontology'
import { ChatApiError } from '../src/chat-request.ts'
import { decideOntologyExecution, ontologyExecutionRouteOf, readOntologyExecutionRequest, type OntologyExecutionRequest } from '../src/ontology-execution-request.ts'

async function refusalOf(call: () => unknown): Promise<ChatApiError> {
  try {
    await call()
  } catch (error: unknown) {
    if (error instanceof ChatApiError) return error
    throw error
  }
  throw new Error('the call was not refused')
}

const noBody = (): Promise<string> => Promise.reject(new Error('the body was read'))

function result(overrides: Partial<OntologyExecutionResult>): OntologyExecutionResult {
  return { action: 'order.CancelOrder', subject_id: 'SO-1002', params: { reason: '不想要了' }, mode: 'submit', status: 'pending_confirmation', reason: '', next: '', notices: [], param_errors: [], rules: [], missing: [], evidence: [], needs_confirmation: true, execution_id: 'e1', receipt: null, ...overrides }
}

/** An agent's executions that answer `e1` for user `U001` and record every call. */
function executions(): { calls: string[]; executions: OntologyAgentExecutions } {
  const calls: string[] = []
  const answer = (decision: string, mode: OntologyExecutionResult['mode'], status: OntologyExecutionResult['status']) => (executionId: string, userId: string): Promise<OntologyExecutionResult> => {
    calls.push(`${decision} ${executionId} ${userId}`)
    return Promise.resolve(executionId === 'e1' && userId === 'U001' ? result({ mode, status, needs_confirmation: status === 'pending_confirmation' }) : result({ mode, status: 'invalid', reason: '没有这笔办理', execution_id: '', needs_confirmation: false }))
  }
  return { calls, executions: { confirm: answer('confirm', 'submit', 'succeeded'), cancel: answer('cancel', 'cancel', 'cancelled'), status: answer('status', 'submit', 'pending_confirmation') } }
}

const request = (overrides: Partial<OntologyExecutionRequest> = {}): OntologyExecutionRequest => ({ executionId: 'e1', decision: 'confirm', agentId: 'order-desk', userId: 'U001', ...overrides })

describe('ontologyExecutionRouteOf', () => {
  it('names the read, the confirm, and the cancel of one execution, each with its method', () => {
    expect(ontologyExecutionRouteOf('/ontology/executions/e1?agent_id=order-desk&user_id=U001')).toMatchObject({ executionId: 'e1', decision: 'status', method: 'GET' })
    expect(ontologyExecutionRouteOf('/ontology/executions/e1/confirm')).toMatchObject({ executionId: 'e1', decision: 'confirm', method: 'POST' })
    expect(ontologyExecutionRouteOf('/ontology/executions/e1/cancel')).toMatchObject({ executionId: 'e1', decision: 'cancel', method: 'POST' })
  })

  it('decodes the execution id', () => {
    expect(ontologyExecutionRouteOf('/ontology/executions/a%2Fb%20c/confirm').executionId).toBe('a/b c')
  })

  it('refuses the bare prefix, an unknown action, and a longer path as not found, and a malformed id as invalid', async () => {
    for (const url of ['/ontology/executions', '/ontology/executions/', '/ontology/executions/e1/retry', '/ontology/executions/e1/confirm/again']) {
      expect(await refusalOf(() => ontologyExecutionRouteOf(url)), url).toMatchObject({ code: 'execution_not_found', status: 404 })
    }
    expect(await refusalOf(() => ontologyExecutionRouteOf('/ontology/executions/%E0%A4%A/confirm'))).toMatchObject({ code: 'invalid_request', status: 400 })
  })
})

describe('readOntologyExecutionRequest', () => {
  it('reads the agent and the user of a decision from its JSON body', async () => {
    const read = await readOntologyExecutionRequest(ontologyExecutionRouteOf('/ontology/executions/e1/cancel'), () => Promise.resolve('{"agent_id":"order-desk","user_id":"U001"}'))

    expect(read).toEqual({ executionId: 'e1', decision: 'cancel', agentId: 'order-desk', userId: 'U001' })
  })

  it('reads the agent and the user of a status read from its query, without reading a body', async () => {
    const read = await readOntologyExecutionRequest(ontologyExecutionRouteOf('/ontology/executions/e1?agent_id=order-desk&user_id=U001'), noBody)

    expect(read).toEqual({ executionId: 'e1', decision: 'status', agentId: 'order-desk', userId: 'U001' })
  })

  it('refuses a request without a user_id with 400: the user is named by the request, as on /chat, and by no header', async () => {
    const confirm = ontologyExecutionRouteOf('/ontology/executions/e1/confirm')

    expect(await refusalOf(() => readOntologyExecutionRequest(confirm, () => Promise.resolve('{"agent_id":"order-desk"}')))).toMatchObject({ code: 'invalid_request', status: 400, message: expect.stringContaining('user_id') as string })
    expect(await refusalOf(() => readOntologyExecutionRequest(ontologyExecutionRouteOf('/ontology/executions/e1?agent_id=order-desk'), noBody))).toMatchObject({ code: 'invalid_request', status: 400 })
  })

  it('refuses a body that is not JSON, lacks the agent, or carries an unknown field', async () => {
    const confirm = ontologyExecutionRouteOf('/ontology/executions/e1/confirm')
    const refusal = (body: string): Promise<ChatApiError> => refusalOf(() => readOntologyExecutionRequest(confirm, () => Promise.resolve(body)))

    expect((await refusal('{')).message).toBe('the body is not JSON')
    expect(await refusal('{"user_id":"U001"}')).toMatchObject({ code: 'invalid_request', message: expect.stringContaining('agent_id') as string })
    expect((await refusal('{"agent_id":"order-desk","user_id":"U001","force":true}')).code).toBe('invalid_request')
  })

  it('passes on the refusal of a body that could not be read', async () => {
    const tooLarge = new ChatApiError('body_too_large', 'the body is larger than 10 bytes')

    expect(await refusalOf(() => readOntologyExecutionRequest(ontologyExecutionRouteOf('/ontology/executions/e1/confirm'), () => Promise.reject(tooLarge)))).toBe(tooLarge)
  })
})

describe('decideOntologyExecution', () => {
  it('carries each decision to the agent\'s executions with the execution and the user, and returns the result as it is', async () => {
    const { calls, executions: agentExecutions } = executions()

    const confirmed = await decideOntologyExecution(agentExecutions, request())
    const cancelled = await decideOntologyExecution(agentExecutions, request({ decision: 'cancel' }))
    const read = await decideOntologyExecution(agentExecutions, request({ decision: 'status' }))

    expect(calls).toEqual(['confirm e1 U001', 'cancel e1 U001', 'status e1 U001'])
    expect(confirmed).toEqual(result({ status: 'succeeded', needs_confirmation: false }))
    expect([cancelled.mode, cancelled.status]).toEqual(['cancel', 'cancelled'])
    expect([read.status, read.needs_confirmation]).toEqual(['pending_confirmation', true])
  })

  it('answers 404 with the engine\'s reason for an execution that does not exist or is another user\'s', async () => {
    const { executions: agentExecutions } = executions()

    for (const decision of ['confirm', 'cancel', 'status'] as const) {
      expect(await refusalOf(() => decideOntologyExecution(agentExecutions, request({ decision, executionId: 'no-such-execution' })))).toMatchObject({ code: 'execution_not_found', status: 404, message: '没有这笔办理' })
      expect(await refusalOf(() => decideOntologyExecution(agentExecutions, request({ decision, userId: 'u2' })))).toMatchObject({ code: 'execution_not_found', status: 404 })
    }
  })

  it('answers 404 for an agent that has no ontology', async () => {
    expect(await refusalOf(() => decideOntologyExecution(undefined, request()))).toMatchObject({ code: 'execution_not_found', status: 404, message: 'agent "order-desk" has no ontology' })
  })
})
