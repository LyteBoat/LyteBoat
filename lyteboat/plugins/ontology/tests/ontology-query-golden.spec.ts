/**
 * The query tool's results against the golden files the reference
 * implementation's Python generated for the same order domain
 * (`fixtures/golden/query-*.json`): each step is one `ontology_query` call as
 * the model makes it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { ontologyActorOf } from '@lyteboat/ontology'
import type { JsonValue } from '@lyteboat/contracts'
import { OntologyAgentQuery } from '../src/ontology-agent-query.ts'
import { withOntologyQueryNextStep } from '../src/ontology-query-tool.ts'
import { ontologyResultTextForModel } from '../src/ontology-tool-result.ts'
import { orderDomainRuntime } from './order-domain-fixture.ts'

interface GoldenQueryStep {
  name: string
  arguments: { target?: string; subject_id?: string; params?: JsonValue; find?: string }
  user_id: string
  content: { [key: string]: JsonValue }
  for_model: string
}

const GOLDEN_DIR = join(import.meta.dirname, 'fixtures', 'golden')
const GOLDEN_SESSION_ID = 's1'

function goldenSteps(fileName: string): GoldenQueryStep[] {
  // The golden files are this repository's own fixtures, written by the generator beside them.
  return JSON.parse(readFileSync(join(GOLDEN_DIR, fileName), 'utf8')) as GoldenQueryStep[]
}

/** The clock is masked, and a value digest hashes each side's own canonical JSON of the fetched value, so neither is compared. */
function comparable(toolResult: JsonValue): JsonValue {
  if (Array.isArray(toolResult)) return toolResult.map(comparable)
  if (typeof toolResult !== 'object' || toolResult === null) return toolResult
  return Object.fromEntries(Object.entries(toolResult).filter(([key]) => key !== 'value_digest').map(([key, inner]) => [key, key === 'observed_at' ? '<time>' : comparable(inner)]))
}

async function queryAsTheToolDoes(agentQuery: OntologyAgentQuery, step: GoldenQueryStep): Promise<{ [key: string]: JsonValue }> {
  const target = (step.arguments.target ?? '').trim()
  const subjectId = (step.arguments.subject_id ?? '').trim()
  const queried = await agentQuery.query(target, {
    subjectId,
    params: step.arguments.params,
    find: (step.arguments.find ?? '').trim(),
    ...step.user_id === '' ? {} : { actor: ontologyActorOf(step.user_id, GOLDEN_SESSION_ID) },
  })
  return { target, subject_id: subjectId, ...withOntologyQueryNextStep(queried) }
}

describe.each(['query-objects-and-links.json', 'query-calculations-rules-dictionary.json', 'query-find.json'])('%s', fileName => {
  const agentQuery = new OntologyAgentQuery(orderDomainRuntime(), ['order'], { hideInternal: true, runSource: 'query' })

  test.each(goldenSteps(fileName).map(step => [step.name, step] as const))('%s returns the reference result, key for key and word for word', async (_name, step) => {
    const toolResult = await queryAsTheToolDoes(agentQuery, step)
    expect(comparable(toolResult)).toEqual(comparable(step.content))
    expect(Object.keys(toolResult)).toEqual(Object.keys(step.content))
    expect(JSON.parse(ontologyResultTextForModel(toolResult))).toEqual(JSON.parse(step.for_model))
  })
})

test('deviation: the text for the model is compact JSON, where the reference writes ", " and ": " and a whole float as 8.0', async () => {
  const agentQuery = new OntologyAgentQuery(orderDomainRuntime(), ['order'], { hideInternal: true })
  const queried = await agentQuery.query('order.shipping_fee', { subjectId: 'SO-1002', actor: ontologyActorOf('U001') })
  expect(ontologyResultTextForModel({ target: 'order.shipping_fee', ...withOntologyQueryNextStep(queried) })).toBe(
    '{"target":"order.shipping_fee","kind":"calculation","status":"known","value":8,"reason":"","next":"","missing":[],"evidence":[{"fact":"order","source":"order.DemoOrderSource","found":true,"reason":""},{"fact":"free_shipping_floor","source":"order.FREE_SHIPPING_FLOOR","found":true,"reason":""}]}',
  )
})
