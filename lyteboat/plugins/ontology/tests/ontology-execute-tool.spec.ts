/**
 * `ontology_execute` against the reference implementation's golden runs on the
 * order domain: the result the tool returns, the text the model reads, and the
 * pending confirmation a page reads, step by step.
 */

import { readFileSync } from 'node:fs'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@lyteboat/contracts'
import type { OntologyExecutionResult } from '@lyteboat/contracts/ontology'
import { ontologyActorOf } from '@lyteboat/ontology'
import { describe, expect, test } from 'vitest'
import { TsCodeGraph } from '../src/code-graph/ts-code-graph.ts'
import { OntologyExecuteRunner } from '../src/ontology-execute-runner.ts'
import { createOntologyExecuteTool } from '../src/ontology-execute-tool.ts'
import { buildOntologyGraph } from '../src/ontology-graph-builder.ts'
import { MemoryExecutionStore } from './fixtures/memory-execution-store.ts'
import { orderDomainRegistry, orderDomainRunner } from './order-domain-fixture.ts'

type JsonObject = { [key: string]: JsonValue }

interface GoldenToolStep {
  name: string
  tool: string
  arguments: JsonObject
  user_id: string
  content: JsonObject
  for_model: string
  events: { custom_type: string; payload: JsonObject }[]
}

interface GoldenInterfaceStep {
  name: string
  interface: 'confirm' | 'cancel' | 'status'
  execution_id: string
  user_id: string
  content: JsonObject
}

type GoldenStep = GoldenToolStep | GoldenInterfaceStep

const GOLDEN_SCENARIOS = [
  'execute-validate',
  'execute-submit-refused',
  'execute-cancel-order-confirmed',
  'execute-cancel-parcels-cancelled',
  'execute-cancel-parcels-confirmed',
  'execute-cancel-by-interface',
] as const

// The two calls dsh's argument schema refuses before the tool runs; each has its own named test below.
const STEPS_REFUSED_BY_THE_ARGUMENT_SCHEMA = new Set(['mode-not-known', 'cancel-order-params-not-an-object'])

const GOLDEN_SESSION_ID = 's1'
const GOLDEN_REQUEST_SCOPE = 's1:run1'

function golden<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(`./fixtures/golden/${name}.json`, import.meta.url), 'utf8')) as T
}

interface OrderDesk {
  tool: ToolDefinition
  runner: OntologyExecuteRunner
  /** Call the tool as one user of the golden session and return what each reader gets. */
  call(args: JsonObject, userId: string): Promise<{ result: JsonObject; forModel: string; meta: JsonValue }>
}

function orderDesk(): OrderDesk {
  const registry = orderDomainRegistry()
  const graph = buildOntologyGraph({
    registry,
    codeGraph: new TsCodeGraph({ nodes: [], edges: [] }),
    root: '/ontology',
    versionId: 'v1',
    domains: [{ name: 'order', label: '订单', description: '' }],
    moduleFiles: new Map(),
  })
  const gateways = new Map(registry.assets('gateway').map(gateway => [gateway.assetId, Reflect.construct(gateway.declared as new () => object, [])]))
  const runner = new OntologyExecuteRunner({ graph, registry, queryRunner: orderDomainRunner(registry), gateways }, new MemoryExecutionStore())
  let userId = ''
  const tool = createOntologyExecuteTool(graph, runner, ['order'], {
    callerOf: () => ({
      actor: userId === '' ? undefined : ontologyActorOf(userId, GOLDEN_SESSION_ID),
      sessionId: GOLDEN_SESSION_ID,
      requestScope: GOLDEN_REQUEST_SCOPE,
    }),
  })
  // The caller is injected above, so the tool reads nothing from its run context.
  const exec = {} as unknown as ToolRunContext
  return {
    tool,
    runner,
    async call(args, asUserId) {
      userId = asUserId
      const value = await tool.execute(args, exec) as JsonObject
      const [block] = tool.output.render(args, value)
      if (block?.type !== 'text') throw new Error('ontology_execute renders one text block')
      return { result: value['result'] as JsonObject, forModel: block.text, meta: tool.output.presentationMeta?.(args, value) ?? {} }
    },
  }
}

/**
 * Bring a result to the golden's masked form: execution ids by the step that
 * made them, the fetch time as `<time>`, and the value digest emptied. The
 * digest hashes the fetched value's JSON text, which the two languages write
 * differently; it is compared by nobody outside the run log.
 */
function masked(value: JsonValue, executionIds: ReadonlyMap<string, string>): JsonValue {
  if (Array.isArray(value)) return value.map(item => masked(item, executionIds))
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
      if (key === 'observed_at' && item !== '') return [key, '<time>']
      if (key === 'value_digest') return [key, '']
      return [key, masked(item, executionIds)]
    }))
  }
  if (typeof value !== 'string') return value
  let text = value
  for (const [stepName, executionId] of executionIds) text = text.replaceAll(executionId, `<execution:${stepName}>`)
  return text
}

function unmasked(value: JsonValue, executionIds: ReadonlyMap<string, string>): JsonValue {
  if (Array.isArray(value)) return value.map(item => unmasked(item, executionIds))
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unmasked(item, executionIds)]))
  if (typeof value !== 'string') return value
  let text = value
  for (const [stepName, executionId] of executionIds) text = text.replaceAll(`<execution:${stepName}>`, executionId)
  return text
}

// Key order is part of what the model reads, so the comparison is on the JSON text.
const jsonText = (value: unknown): string => JSON.stringify(value)

describe('ontology_execute answers as the reference implementation does on the order domain', () => {
  for (const scenario of GOLDEN_SCENARIOS) {
    test(`golden run ${scenario}`, async () => {
      const desk = orderDesk()
      const executionIds = new Map<string, string>()
      const remember = (stepName: string, result: JsonObject): void => {
        const executionId = result['execution_id']
        if (typeof executionId === 'string' && executionId !== '' && ![...executionIds.values()].includes(executionId)) executionIds.set(stepName, executionId)
      }
      let compared = 0
      for (const step of golden<GoldenStep[]>(scenario)) {
        if (STEPS_REFUSED_BY_THE_ARGUMENT_SCHEMA.has(step.name)) continue
        if ('interface' in step) {
          const executionId = unmasked(step.execution_id, executionIds) as string
          // The result is the runner's plain JSON; its interface only lacks an index signature.
          const result = await desk.runner[step.interface](executionId, step.user_id) as unknown as JsonObject
          expect(jsonText(masked(result, executionIds)), `${scenario} / ${step.name}`).toBe(jsonText(masked(step.content, executionIds)))
          compared += 1
          continue
        }
        const args = unmasked(step.arguments, executionIds) as JsonObject
        const { result, forModel, meta } = await desk.call(args, step.user_id)
        remember(step.name, result)
        expect(jsonText(masked(result, executionIds)), `${scenario} / ${step.name} result`).toBe(jsonText(masked(step.content, executionIds)))
        expect(jsonText(masked(JSON.parse(forModel) as JsonValue, executionIds)), `${scenario} / ${step.name} for the model`).toBe(jsonText(JSON.parse(step.for_model)))
        const confirmation = step.events.find(event => event.custom_type === 'ontology_confirmation')?.payload
        const expectedMeta = confirmation === undefined ? {} : {
          lyteboat: {
            pendingConfirmation: {
              executionId: confirmation['execution_id'],
              action: confirmation['action'],
              actionLabel: confirmation['action_label'],
              subjectId: confirmation['subject_id'],
              params: confirmation['params'],
              notices: confirmation['notices'],
            },
          },
        }
        expect(masked(meta, executionIds), `${scenario} / ${step.name} meta`).toEqual(expectedMeta)
        compared += 1
      }
      expect(compared).toBeGreaterThan(0)
    })
  }

  test('the tool the model sees has the reference name, description, and parameters', () => {
    const expected = golden<{ name: string; description: string; parameters: { function: { parameters: { properties: Record<string, JsonObject>; required: string[] } } } }[]>('tool-definitions')
      .find(definition => definition.name === 'ontology_execute')
    const { tool } = orderDesk()
    const parameters = tool.parameters as { properties: Record<string, JsonObject>; required: string[] }

    expect(tool.name).toBe(expected?.name)
    expect(tool.description).toBe(expected?.description)
    expect(parameters.required).toEqual(expected?.parameters.function.parameters.required)
    const described = Object.fromEntries(Object.entries(parameters.properties).map(([name, property]) => [
      name,
      { type: property['type'], description: property['description'], ...(property['enum'] === undefined ? {} : { enum: property['enum'] }) },
    ]))
    expect(jsonText(described)).toBe(jsonText(expected?.parameters.function.parameters.properties))
  })
})

describe('where ontology_execute deliberately departs from the reference implementation', () => {
  test('a mode outside the four is refused by the argument schema, not answered by the tool', async () => {
    const desk = orderDesk()

    const call = desk.call({ mode: 'refund', action: 'order.CancelOrder', subject_id: 'SO-1002' }, 'U001')

    await expect(call).rejects.toBeInstanceOf(ToolArgsError)
  })

  test('params that are not an object are refused by the argument schema, not answered by the tool', async () => {
    const desk = orderDesk()

    const call = desk.call({ mode: 'validate', action: 'order.CancelOrder', subject_id: 'SO-1002', params: '不想要了' }, 'U001')

    await expect(call).rejects.toBeInstanceOf(ToolArgsError)
  })

  test('the pending confirmation rides the result meta and the model text does not carry it', async () => {
    const desk = orderDesk()

    const { result, forModel, meta } = await desk.call({ mode: 'submit', action: 'order.CancelOrder', subject_id: 'SO-1002' }, 'U001')

    const executionId = (result as unknown as OntologyExecutionResult).execution_id
    expect(meta).toEqual({
      lyteboat: {
        pendingConfirmation: {
          executionId,
          action: 'order.CancelOrder',
          actionLabel: '取消订单',
          subjectId: 'SO-1002',
          params: { reason: '' },
          notices: ['取消以后货款原路退回，一般三个工作日到账'],
        },
      },
    })
    expect(forModel).not.toContain('pendingConfirmation')
    expect(forModel).not.toContain('actionLabel')
  })

  test('a status read of a waiting execution carries no pending confirmation', async () => {
    const desk = orderDesk()
    const submitted = await desk.call({ mode: 'submit', action: 'order.CancelOrder', subject_id: 'SO-1002' }, 'U001')
    const executionId = (submitted.result as unknown as OntologyExecutionResult).execution_id

    const { result, meta } = await desk.call({ mode: 'status', execution_id: executionId }, 'U001')

    expect(result['status']).toBe('pending_confirmation')
    expect(meta).toEqual({})
  })
})
