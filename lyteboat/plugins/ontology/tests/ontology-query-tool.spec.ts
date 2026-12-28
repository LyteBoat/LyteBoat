/** The `ontology_query` tool: its definition against the reference's, who it queries as, and what a presenter may add. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@lyteboat/contracts'
import { OntologyAgentQuery } from '../src/ontology-agent-query.ts'
import { createOntologyQueryTool, withOntologyQueryNextStep } from '../src/ontology-query-tool.ts'
import type { OntologyResultPresenter } from '../src/ontology-result-presenter.ts'
import type { OntologyRequestContextReader, OntologyToolValue } from '../src/ontology-tool-result.ts'
import { orderDomainRuntime } from './order-domain-fixture.ts'

interface GoldenToolDefinition {
  name: string
  description: string
  parameters: { function: { parameters: { properties: { [name: string]: { type: string; description: string } }; required: string[] } } }
}

const AGENT_OF_SESSION_S1 = { session: { id: 's1' } } as Agent

function requestContextOwnedBy(userId: string | null): OntologyRequestContextReader {
  return { ownerOf: () => userId === null ? null : { kind: 'user', id: userId }, contextOf: () => ({}) }
}

function runContext(concluded: string[] = []): ToolRunContext {
  // The tool reads the agent and the call id, and may conclude the turn: the rest of a run context is the kernel's.
  return { agent: AGENT_OF_SESSION_S1, callId: 'call-1', concludeTurn: () => { concluded.push('concluded') } } as unknown as ToolRunContext
}

function queryTool(userId: string | null, presenter?: OntologyResultPresenter, warned: string[] = []) {
  const agentQuery = new OntologyAgentQuery(orderDomainRuntime(), ['order'], { hideInternal: true })
  return createOntologyQueryTool(agentQuery, {
    requestContext: requestContextOwnedBy(userId),
    logger: { warn: message => { warned.push(message) } },
    ...presenter === undefined ? {} : { presenter },
  })
}

async function run(tool: ReturnType<typeof queryTool>, args: { [key: string]: JsonValue }, exec = runContext()): Promise<OntologyToolValue> {
  return await tool.execute(args as never, exec) as OntologyToolValue
}

test('ontology_query carries the reference description, parameters, and parameter texts', () => {
  // The golden file is this repository's own fixture, written by the reference's generator.
  const goldenDefinitions = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'golden', 'tool-definitions.json'), 'utf8')) as GoldenToolDefinition[]
  const golden = goldenDefinitions.find(definition => definition.name === 'ontology_query')!
  const tool = queryTool('U001')
  const goldenParameters = golden.parameters.function.parameters
  expect(tool.name).toBe(golden.name)
  expect(tool.description).toBe(golden.description)
  const parameters = tool.parameters as { properties: { [name: string]: { type: string; description: string } }; required: string[] }
  expect(Object.entries(parameters.properties).map(([name, parameter]) => [name, parameter.type, parameter.description])).toEqual(
    Object.entries(goldenParameters.properties).map(([name, parameter]) => [name, parameter.type, parameter.description]),
  )
  expect(parameters.required).toEqual(goldenParameters.required)
})

test('ontology_query reads as the owner of the calling session, and the model reads the result without digests and times', async () => {
  const toolValue = await run(queryTool('U001'), { target: 'order.Order', subject_id: ' SO-1001 ' })
  expect(toolValue.result).toMatchObject({ target: 'order.Order', subject_id: 'SO-1001', status: 'found' })
  expect(JSON.stringify(toolValue.result)).toContain('observed_at')
  expect(toolValue.digest).not.toContain('observed_at')
  expect(toolValue.digest).not.toContain('value_digest')
  expect(JSON.parse(toolValue.digest)).toMatchObject({ status: 'found' })
  expect(toolValue.meta).toEqual({})
})

test('ontology_query refuses another buyer\'s order, and reads nothing as a session without an owner', async () => {
  const asOther = await run(queryTool('U002'), { target: 'order.Order', subject_id: 'SO-1001' })
  expect(asOther.result).toMatchObject({ status: 'forbidden', next: '当前用户不能看这个对象。把 reason 告诉用户，不换别的入口再查。' })
  const asNobody = await run(queryTool(null), { target: 'order.Order', subject_id: 'SO-1001' })
  expect((asNobody.result as { status: string }).status).not.toBe('found')
})

test('a presenter adds cards, a digest, and state, ends the turn, and cannot change the result', async () => {
  const concluded: string[] = []
  const presenter: OntologyResultPresenter = {
    present: async outcome => {
      outcome.result['status'] = 'changed by the presenter'
      return {
        cards: [{ surfaceId: 'order-card', components: [] } as never],
        digest: `${outcome.toolName} ${outcome.toolCallId} ${String(outcome.toolArgs['subject_id'])}`,
        stateDelta: { last_order: 'SO-1001' },
        concludesTurn: true,
      }
    },
  }
  const toolValue = await run(queryTool('U001', presenter), { target: 'order.Order', subject_id: 'SO-1001' }, runContext(concluded))
  expect(toolValue.result).toMatchObject({ status: 'found' })
  expect(toolValue.digest).toBe('ontology_query call-1 SO-1001')
  expect(toolValue.meta).toEqual({ cards: [{ surfaceId: 'order-card', components: [] }], stateDelta: { last_order: 'SO-1001' } })
  expect(concluded).toEqual(['concluded'])
})

test('a presenter that throws loses no fact: the result is returned as without a presenter, with a warning', async () => {
  const warned: string[] = []
  const presenter: OntologyResultPresenter = { present: async () => { throw new TypeError('the card template is missing') } }
  const toolValue = await run(queryTool('U001', presenter, warned), { target: 'order.Order', subject_id: 'SO-1001' })
  expect(JSON.parse(toolValue.digest)).toMatchObject({ status: 'found' })
  expect(toolValue.meta).toEqual({})
  expect(warned).toHaveLength(1)
})

test('next sits right behind reason and is empty for a status that needs no word', () => {
  const withNext = withOntologyQueryNextStep({ status: 'found', reason: '', missing: [] })
  expect(Object.keys(withNext)).toEqual(['status', 'reason', 'next', 'missing'])
  expect(withNext['next']).toBe('')
})
