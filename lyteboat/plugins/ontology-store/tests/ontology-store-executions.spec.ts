/**
 * The `ontologyStore` service's ledger: how an execution is created once per
 * request key, read back, found by fingerprint, and moved between statuses,
 * and that one agent never reaches another's rows.
 */
import { describe, expect, test } from 'vitest'
import type { OntologyExecutionEntry, OntologyExecutionStore } from '@lyteboat/contracts/ontology'
import { mountOntologyStore, ontologyDatabaseFile } from './fixtures/ontology-store-host.ts'

function execution(executionId = 'e1', overrides: Partial<OntologyExecutionEntry> = {}): OntologyExecutionEntry {
  return {
    executionId,
    requestKey: `key-${executionId}`,
    fingerprint: 'fp-1',
    agentId: 'agent_a',
    actionId: 'shop.orders.place_order',
    subjectId: 'order-42',
    paramsJson: '{"qty": 2}',
    status: 'pending',
    factsDigest: 'digest-1',
    graphVersion: 'v1',
    sessionId: 's1',
    userId: 'u1',
    createdAt: 1_000,
    updatedAt: 1_000,
    receiptJson: '',
    error: '',
    ...overrides,
  }
}

async function ledger(agentId = 'agent_a'): Promise<OntologyExecutionStore> {
  return (await mountOntologyStore()).ontologyStore.executionsOf(agentId)
}

describe('ontologyStore.executionsOf(agent).createExecution', () => {
  test('a new request is stored and read back by its id and by its request key', async () => {
    const store = await ledger()
    const entry = execution()

    const created = await store.createExecution(entry)

    expect(created).toEqual(entry)
    expect(await store.getExecution('e1')).toEqual(entry)
    expect(await store.getExecutionByRequestKey('key-e1')).toEqual(entry)
  })

  test('a second request with a taken request key writes nothing and returns the first row', async () => {
    const store = await ledger()
    const first = execution('e1', { requestKey: 'same-key' })
    await store.createExecution(first)

    const second = await store.createExecution(execution('e2', { requestKey: 'same-key', paramsJson: '{"qty": 9}' }))

    expect(second).toEqual(first)
    expect(await store.getExecution('e2')).toBeUndefined()
  })

  test('request keys that differ only in case are two executions', async () => {
    const store = await ledger()
    await store.createExecution(execution('e1', { requestKey: 'Key-A' }))

    const second = await store.createExecution(execution('e2', { requestKey: 'key-a' }))

    expect(second.executionId).toBe('e2')
    expect((await store.getExecutionByRequestKey('Key-A'))?.executionId).toBe('e1')
  })

  test('of concurrent requests with one request key exactly one row is kept, and every caller gets it', async () => {
    const store = await ledger()
    const entries = [0, 1, 2, 3, 4].map(index => execution(`e${index}`, { requestKey: 'same-key' }))

    const created = await Promise.all(entries.map(entry => store.createExecution(entry)))

    const winners = new Set(created.map(row => row.executionId))
    expect(winners.size).toBe(1)
    const stored = await Promise.all(entries.map(entry => store.getExecution(entry.executionId)))
    expect(stored.flatMap(row => row === undefined ? [] : [row.executionId])).toEqual([...winners])
  })

  test('an execution id that belongs to another request key is refused', async () => {
    const store = await ledger()
    await store.createExecution(execution('e1', { requestKey: 'key-a' }))

    await expect(store.createExecution(execution('e1', { requestKey: 'key-b' }))).rejects.toThrow('executionId e1 belongs to another request key')
  })

  test('the row is stored under the store\'s agent, whatever agent the entry names', async () => {
    const store = await ledger('agent_a')

    const created = await store.createExecution(execution('e1', { agentId: 'agent_b' }))

    expect(created.agentId).toBe('agent_a')
    expect((await store.getExecution('e1'))?.agentId).toBe('agent_a')
  })
})

describe('ontologyStore.executionsOf(agent) reads', () => {
  test('an unknown id and an unknown request key read as undefined', async () => {
    const store = await ledger()
    await store.createExecution(execution())

    expect(await store.getExecution('missing')).toBeUndefined()
    expect(await store.getExecutionByRequestKey('missing')).toBeUndefined()
  })

  test('findExecutionsByFingerprint keeps the given statuses, newest first', async () => {
    const store = await ledger()
    await store.createExecution(execution('old', { createdAt: 1_000 }))
    await store.createExecution(execution('new', { createdAt: 3_000 }))
    await store.createExecution(execution('done', { createdAt: 2_000, status: 'succeeded' }))
    await store.createExecution(execution('other', { createdAt: 4_000, fingerprint: 'fp-2' }))

    const pending = await store.findExecutionsByFingerprint('fp-1', ['pending'])
    const both = await store.findExecutionsByFingerprint('fp-1', ['pending', 'succeeded'])

    expect(pending.map(row => row.executionId)).toEqual(['new', 'old'])
    expect(both.map(row => row.executionId)).toEqual(['new', 'done', 'old'])
  })

  test('findExecutionsByFingerprint with no status finds nothing', async () => {
    const store = await ledger()
    await store.createExecution(execution())

    expect(await store.findExecutionsByFingerprint('fp-1', [])).toEqual([])
  })
})

describe('ontologyStore.executionsOf(agent).transitionExecution', () => {
  test('moves an execution at the expected status and writes only the fields given', async () => {
    const store = await ledger()
    const entry = execution()
    await store.createExecution(entry)

    const moved = await store.transitionExecution('e1', 'pending', 'succeeded', { updatedAt: 2_000, receiptJson: '{"order_no": "A1"}' })

    expect(moved).toBe(true)
    expect(await store.getExecution('e1')).toEqual({ ...entry, status: 'succeeded', updatedAt: 2_000, receiptJson: '{"order_no": "A1"}' })
  })

  test('writes the error, the facts digest, the graph version, and the params when given', async () => {
    const store = await ledger()
    await store.createExecution(execution('e1', { paramsJson: '{"qty": 1}' }))

    await store.transitionExecution('e1', 'pending', 'stale', { updatedAt: 2_000, error: '事实已变', factsDigest: 'digest-2' })
    const kept = await store.getExecution('e1')
    await store.transitionExecution('e1', 'stale', 'submitting', { updatedAt: 3_000, graphVersion: 'v2', paramsJson: '{"qty": 2}' })
    const replaced = await store.getExecution('e1')

    expect(kept).toMatchObject({ status: 'stale', error: '事实已变', factsDigest: 'digest-2', paramsJson: '{"qty": 1}', graphVersion: 'v1' })
    expect(replaced).toMatchObject({ status: 'submitting', error: '事实已变', graphVersion: 'v2', paramsJson: '{"qty": 2}' })
  })

  test('gives an execution a new request key, and the old key no longer finds it', async () => {
    const store = await ledger()
    await store.createExecution(execution('e1', { status: 'uncertain' }))

    const moved = await store.transitionExecution('e1', 'uncertain', 'submitting', { updatedAt: 2_000, requestKey: 'key-retry' })

    expect(moved).toBe(true)
    expect((await store.getExecutionByRequestKey('key-retry'))?.executionId).toBe('e1')
    expect(await store.getExecutionByRequestKey('key-e1')).toBeUndefined()
  })

  test('keeps its own request key when the transition names it again', async () => {
    const store = await ledger()
    await store.createExecution(execution('e1', { status: 'uncertain' }))

    expect(await store.transitionExecution('e1', 'uncertain', 'submitting', { updatedAt: 2_000, requestKey: 'key-e1' })).toBe(true)
  })

  test('does not move when the new request key is another execution\'s, and leaves the row as it was', async () => {
    const store = await ledger()
    const entry = execution('e1', { status: 'uncertain' })
    await store.createExecution(entry)
    await store.createExecution(execution('e2'))

    const moved = await store.transitionExecution('e1', 'uncertain', 'submitting', { updatedAt: 2_000, requestKey: 'key-e2' })

    expect(moved).toBe(false)
    expect(await store.getExecution('e1')).toEqual(entry)
  })

  test('does not move from another status than the stored one, nor an unknown execution', async () => {
    const store = await ledger()
    const entry = execution('e1', { status: 'submitting' })
    await store.createExecution(entry)

    expect(await store.transitionExecution('e1', 'pending', 'succeeded', { updatedAt: 2_000, receiptJson: '{}' })).toBe(false)
    expect(await store.transitionExecution('missing', 'pending', 'succeeded', { updatedAt: 2_000 })).toBe(false)
    expect(await store.getExecution('e1')).toEqual(entry)
  })

  test('of concurrent transitions from one status exactly one moves', async () => {
    const store = await ledger()
    await store.createExecution(execution())

    const moved = await Promise.all([0, 1, 2, 3, 4].map(index => store.transitionExecution('e1', 'pending', 'submitting', { updatedAt: 2_000 + index })))

    expect(moved.filter(Boolean)).toHaveLength(1)
    expect((await store.getExecution('e1'))?.status).toBe('submitting')
  })
})

describe('ontologyStore.executionsOf', () => {
  test('one agent neither reads nor moves another agent\'s executions', async () => {
    const ctx = await mountOntologyStore()
    const storeA = ctx.ontologyStore.executionsOf('agent_a')
    const storeB = ctx.ontologyStore.executionsOf('agent_b')
    const entry = execution('e1', { requestKey: 'same-key' })
    await storeA.createExecution(entry)

    expect(await storeB.getExecution('e1')).toBeUndefined()
    expect(await storeB.getExecutionByRequestKey('same-key')).toBeUndefined()
    expect(await storeB.findExecutionsByFingerprint('fp-1', ['pending'])).toEqual([])
    expect(await storeB.transitionExecution('e1', 'pending', 'succeeded', { updatedAt: 2_000 })).toBe(false)
    expect(await storeA.getExecution('e1')).toEqual(entry)
  })

  test('two agents each keep an execution under the same request key and the same id', async () => {
    const ctx = await mountOntologyStore()
    const entryA = execution('e1', { requestKey: 'same-key' })
    const entryB = execution('e1', { requestKey: 'same-key', agentId: 'agent_b', subjectId: 'order-7' })

    await ctx.ontologyStore.executionsOf('agent_a').createExecution(entryA)
    const createdB = await ctx.ontologyStore.executionsOf('agent_b').createExecution(entryB)

    expect(createdB).toEqual(entryB)
    expect(await ctx.ontologyStore.executionsOf('agent_a').getExecutionByRequestKey('same-key')).toEqual(entryA)
  })

  test('refuses an empty agent id', async () => {
    const ctx = await mountOntologyStore()

    expect(() => ctx.ontologyStore.executionsOf('')).toThrow('needs a non-empty agentId')
  })

  test('a second process on the same database file finds the executions the first wrote', async () => {
    const file = ontologyDatabaseFile()
    await (await mountOntologyStore(file)).ontologyStore.executionsOf('agent_a').createExecution(execution())

    const other = await mountOntologyStore(file)

    expect(await other.ontologyStore.executionsOf('agent_a').getExecution('e1')).toEqual(execution())
  })
})
