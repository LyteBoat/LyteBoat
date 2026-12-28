/**
 * The order domain, compiled from this package and mounted on the unit host,
 * against the golden files the Python engine wrote for the same domain
 * (`fixtures/golden`): the guide in the system prompt word for word, and every
 * discover, query, and execute step as the model reads its result. The domain
 * is loaded from `lib/`, so the package is built first.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { JsonValue } from '@lyteboat/contracts'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import LyteboatDistroService from '@lyteboat/distro'
import OntologyService from '@lyteboat/ontology'
import OntologyStoreService from '@lyteboat/ontology-store'
import OntologyStoreRunsService from '@lyteboat/ontology-store/runs'
import RequestContextService from '@lyteboat/request-context'
import { MockAdapter, createLyteboatUnitHost, followUpAndWait, textResponse, toolCallResponse } from '@lyteboat/testkit'
import { lyteboatTempDir } from '@lyteboat/testkit/scratch'
import ToolPolicyService from '@lyteboat/tool-policy'

type JsonObject = { [key: string]: JsonValue }

interface GoldenToolStep {
  name: string
  tool: string
  arguments: JsonObject
  user_id: string
  for_model: string
}

interface GoldenInterfaceStep {
  name: string
  interface: 'confirm' | 'cancel' | 'status'
  execution_id: string
  user_id: string
  content: JsonObject
}

type GoldenStep = GoldenToolStep | GoldenInterfaceStep

const ONTOLOGY_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const GOLDEN_DIR = fileURLToPath(new URL('./fixtures/golden', import.meta.url))
const AGENT_ID = 'order-desk'

const STATELESS_SCENARIOS = ['discover', 'query-objects-and-links', 'query-calculations-rules-dictionary', 'query-find', 'execute-validate', 'execute-submit-refused']
const EXECUTION_SCENARIOS = ['execute-cancel-order-confirmed', 'execute-cancel-parcels-cancelled', 'execute-cancel-parcels-confirmed', 'execute-cancel-by-interface']

// dsh checks a call against the tool's parameter schema before the tool runs, so these calls never reach the engine; the Python tool answered them itself with `invalid`.
const STEPS_REFUSED_BY_THE_PARAMETER_SCHEMA = new Set(['params-not-an-object', 'mode-not-known', 'cancel-order-params-not-an-object'])

function golden(fileName: string): string {
  return readFileSync(join(GOLDEN_DIR, fileName), 'utf8')
}

const goldenSteps = (scenario: string): GoldenStep[] => JSON.parse(golden(`${scenario}.json`)) as GoldenStep[]

/** One host with the order domain, its ledger in a database of its own, and the scripted model's queue. */
interface OrderDeskHost {
  ctx: Context
  adapter: MockAdapter
  modelReplies: ConstructorParameters<typeof MockAdapter>[0]
  agents: Map<string, Agent>
  executionIds: Map<string, string>
}

async function orderDeskHost(): Promise<OrderDeskHost> {
  const modelReplies: OrderDeskHost['modelReplies'] = []
  const adapter = new MockAdapter(modelReplies)
  const ctx = await createLyteboatUnitHost(adapter)
  await ctx.plugin(LyteboatDistroService)
  await ctx.plugin(ToolPolicyService)
  await ctx.plugin(RequestContextService)
  await ctx.plugin(DatasourceSqlService, { file: join(lyteboatTempDir('order-golden'), 'db', 'lyteboat.sqlite') })
  await ctx.plugin(OntologyStoreService)
  await ctx.plugin(OntologyStoreRunsService)
  await ctx.plugin(OntologyService, { root: ONTOLOGY_ROOT })
  ctx.ontology.declare({ agentId: AGENT_ID, domains: ['order'] })
  return { ctx, adapter, modelReplies, agents: new Map(), executionIds: new Map() }
}

/** Each user talks in a session of their own; the empty user id is a request that names no user. */
async function agentOf(host: OrderDeskHost, userId: string): Promise<Agent> {
  const known = host.agents.get(userId)
  if (known !== undefined) return known
  const agent = await host.ctx.agentLoop.create(SessionId(`golden-${userId === '' ? 'nobody' : userId}`), { provider: 'mock', model: 'mock' })
  host.agents.set(userId, agent)
  return agent
}

function withExecutionIds(value: JsonValue, replace: (text: string) => string): JsonValue {
  if (Array.isArray(value)) return value.map(item => withExecutionIds(item, replace))
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withExecutionIds(item, replace)]))
  return typeof value === 'string' ? replace(value) : value
}

/** The golden's `<execution:step>` placeholders as this run's ids. */
function unmasked(host: OrderDeskHost, value: JsonValue): JsonValue {
  return withExecutionIds(value, text => [...host.executionIds].reduce((replaced, [stepName, executionId]) => replaced.replaceAll(`<execution:${stepName}>`, executionId), text))
}

/** This run's ids as the golden's placeholders, with the two fields no two runs share brought to the golden's form. */
function masked(host: OrderDeskHost, value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(item => masked(host, item))
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
      if (key === 'observed_at' && item !== '') return [key, '<time>']
      // The digest hashes the fetched value's JSON text, which Python and JavaScript write differently.
      if (key === 'value_digest') return [key, '']
      return [key, masked(host, item)]
    }))
  }
  return withExecutionIds(value, text => [...host.executionIds].reduce((replaced, [stepName, executionId]) => replaced.replaceAll(executionId, `<execution:${stepName}>`), text))
}

function rememberExecutionId(host: OrderDeskHost, stepName: string, toolResult: JsonObject): void {
  const executionId = toolResult['execution_id']
  if (typeof executionId === 'string' && executionId !== '' && ![...host.executionIds.values()].includes(executionId)) host.executionIds.set(stepName, executionId)
}

/** What the model read for each tool call of the agent's latest turn, in call order. */
function resultsForModel(agent: Agent, callIds: readonly string[]): JsonObject[] {
  const results = agent.session.snapshotEvents().filter((event): event is SessionEvent<'tool/result'> => event.type === 'tool/result')
  return callIds.map((callId) => {
    const [block] = results.find(result => result.data.message.toolCallId === callId)?.data.message.content ?? []
    if (block?.type !== 'text') throw new Error(`no text result for ${callId}`)
    return JSON.parse(block.text) as JsonObject
  })
}

// Key order is part of what the model reads, so results are compared as JSON text; parsing first sets aside Python's separators and its `8.0`.
const jsonText = (value: JsonValue): string => JSON.stringify(value)

/**
 * Make the tool calls of consecutive steps in one turn of their user, as the
 * golden run made them in one run, and compare what the model read.
 */
async function compareToolSteps(host: OrderDeskHost, scenario: string, steps: readonly GoldenToolStep[]): Promise<void> {
  const [first] = steps
  if (first === undefined) return
  const agent = await agentOf(host, first.user_id)
  const callIds = steps.map(step => `${scenario}/${step.name}`)
  // Each call is scripted when the model is asked for it, so a later step can name the execution an earlier one of the same turn returned.
  for (const [index, step] of steps.entries()) {
    host.modelReplies.push(() => {
      if (index > 0) rememberExecutionId(host, steps[index - 1]!.name, resultsForModel(agent, [callIds[index - 1]!])[0]!)
      return toolCallResponse(callIds[index]!, step.tool, unmasked(host, step.arguments) as JsonObject)
    })
  }
  host.modelReplies.push(textResponse('好的'))
  const request = { requestId: `${scenario}/${first.name}`, ...first.user_id === '' ? {} : { owner: { kind: 'user' as const, id: first.user_id } } }
  await followUpAndWait(agent, host.ctx.requestContext.message(first.name, request))

  const read = resultsForModel(agent, callIds)
  for (const [index, step] of steps.entries()) {
    rememberExecutionId(host, step.name, read[index]!)
    expect(jsonText(masked(host, read[index]!)), `${scenario} / ${step.name}`).toBe(jsonText(JSON.parse(step.for_model) as JsonValue))
  }
}

async function compareScenario(host: OrderDeskHost, scenario: string): Promise<number> {
  const steps = goldenSteps(scenario).filter(step => !STEPS_REFUSED_BY_THE_PARAMETER_SCHEMA.has(step.name))
  let turn: GoldenToolStep[] = []
  for (const step of steps) {
    if (!('interface' in step) && (turn.length === 0 || turn[0]?.user_id === step.user_id)) {
      turn.push(step)
      continue
    }
    await compareToolSteps(host, scenario, turn)
    turn = []
    if (!('interface' in step)) {
      turn.push(step)
      continue
    }
    const executions = host.ctx.ontology.executionsOf(AGENT_ID)
    const executionId = unmasked(host, step.execution_id) as string
    // The result is plain JSON; its interface only lacks an index signature.
    const result = await executions?.[step.interface](executionId, step.user_id) as unknown as JsonObject
    expect(jsonText(masked(host, result)), `${scenario} / ${step.name}`).toBe(jsonText(masked(host, step.content)))
  }
  await compareToolSteps(host, scenario, turn)
  return steps.length
}

test('the order desk\'s system prompt carries the guide word for word, and the model is offered the three tools as defined', async () => {
  const host = await orderDeskHost()
  host.modelReplies.push(textResponse('好的'))

  await followUpAndWait(await agentOf(host, 'U001'), '你好')

  const [request] = host.adapter.requests
  expect(JSON.stringify(request?.messages[0])).toContain(JSON.stringify(golden('agent-guide.txt').trimEnd()).slice(1, -1))
  const definitions = JSON.parse(golden('tool-definitions.json')) as { name: string; description: string }[]
  const offered = (request?.tools ?? []).map(tool => ({ name: tool.name, description: tool.description })).sort((left, right) => left.name.localeCompare(right.name))
  expect(offered).toEqual(definitions.map(({ name, description }) => ({ name, description })).sort((left, right) => left.name.localeCompare(right.name)))
})

describe('the order domain answers the model as the Python engine does', () => {
  test.each(STATELESS_SCENARIOS)('golden run %s', async (scenario) => {
    const host = await orderDeskHost()

    expect(await compareScenario(host, scenario)).toBeGreaterThan(0)
  })

  test.each(EXECUTION_SCENARIOS)('golden run %s, through the ledger and the confirm entry', async (scenario) => {
    const host = await orderDeskHost()

    expect(await compareScenario(host, scenario)).toBeGreaterThan(0)
  })
})
