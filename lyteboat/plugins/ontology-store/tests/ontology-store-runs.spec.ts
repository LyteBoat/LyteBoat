/**
 * The `ontologyStoreRuns` service: how runs merge into executions, how they
 * are counted, which recent ones a listing returns, and what a purge removes.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { OntologyRunStore } from '@lyteboat/contracts/ontology'
import { ontologyTables } from '../src/ontology-tables.ts'
import { SqlOntologyRunStore } from '../src/sql-ontology-run-store.ts'
import { mountOntologyStore } from './fixtures/ontology-store-host.ts'

const T0 = 1_766_000_000_000
const OUTCOMES: Readonly<Record<string, readonly [checkOutcome: string, stoppedAt: string]>> = {
  'passed': ['passed', ''],
  'refused': ['refused', 'shop.rule'],
  'refused-elsewhere': ['refused', 'shop.other_rule'],
  'missed': ['missed', 'shop.source'],
  'unchecked': ['', ''],
  'answered': ['answered', ''],
}

interface SampleRun {
  executionId?: string
  applied?: boolean
  attempt?: string
  agentId?: string
  source?: string
  domain?: string
}

/** Writes runs and ledger rows in time order, at T0 plus a few milliseconds. */
class RunLog {
  private written = 0

  constructor(private readonly ctx: Context, readonly runs: OntologyRunStore) {}

  async run(route: string, at: number, sample: SampleRun = {}): Promise<string> {
    this.written += 1
    const runId = `r${String(this.written).padStart(3, '0')}`
    const domain = sample.domain ?? 'shop'
    const [checkOutcome, stoppedAt] = OUTCOMES[route] ?? ['', '']
    await this.runs.appendRun(
      { agentId: sample.agentId ?? 'agent_a', runId, source: sample.source ?? 'execute', event: 'validate', executionId: sample.executionId ?? '', applied: sample.applied ?? false, domain, subjectId: 'o1', attemptKey: sample.attempt ?? 'a1', pathKey: `${domain}:${route}`, reasonsJson: '[]', graphVersion: 'v1', sessionId: 's1', createdAt: T0 + at },
      { pathKey: `${domain}:${route}`, domain, entryId: 'shop.place', checkOutcome, stoppedAt, stepsJson: '[]' },
    )
    return runId
  }

  async ledger(executionId: string, status: string, at: number, row: { agentId?: string; error?: string } = {}): Promise<void> {
    const agentId = row.agentId ?? 'agent_a'
    await this.ctx.ontologyStore.executionsOf(agentId).createExecution({ executionId, requestKey: executionId, fingerprint: 'f', agentId, actionId: 'shop.place', subjectId: 'o1', paramsJson: '{}', status, factsDigest: 'd', graphVersion: 'v1', sessionId: 's1', userId: 'u1', createdAt: T0 + at, updatedAt: T0 + at, receiptJson: '', error: row.error ?? '' })
  }

  async counted(since = 0): Promise<string[]> {
    const counts = await this.runs.countExecutions('shop', T0 + since)
    return counts.map(count => `${String(count.status)}|${count.pathKey.replace('shop:', '')}|${String(count.count)}`).sort()
  }

  async recent(routes: readonly string[], listing: { limit?: number; statuses?: readonly string[] } = {}): Promise<string[]> {
    const entries = await this.runs.listRecentExecutions({ domain: 'shop', since: T0, pathKeys: routes.map(route => `shop:${route}`), limit: listing.limit ?? 5, ...listing.statuses === undefined ? {} : { statuses: listing.statuses } })
    return entries.map(entry => entry.run.runId)
  }
}

async function runLog(recentPageRows?: number): Promise<RunLog> {
  const ctx = await mountOntologyStore()
  // A page of two runs makes a listing read on; the service's own store reads 200 at a time.
  const runs = recentPageRows === undefined ? ctx.ontologyStoreRuns.runs() : new SqlOntologyRunStore(ctx.ontologyStore[ontologyTables](), ctx.datasourceSql, recentPageRows)
  return new RunLog(ctx, runs)
}

describe('ontologyStoreRuns.runs().appendRun', () => {
  test('two runs on one path store the path once, and each run as it was written', async () => {
    const log = await runLog()
    await log.run('refused', 1)
    await log.run('refused', 2, { attempt: 'a2' })

    expect(await log.runs.listPaths('shop')).toEqual([{ pathKey: 'shop:refused', domain: 'shop', entryId: 'shop.place', checkOutcome: 'refused', stoppedAt: 'shop.rule', stepsJson: '[]' }])
    const [latest] = await log.runs.listRecentExecutions({ domain: 'shop', since: T0, pathKeys: ['shop:refused'], limit: 1 })
    expect(latest).toEqual({
      run: { agentId: 'agent_a', runId: 'r002', source: 'execute', event: 'validate', executionId: '', applied: false, domain: 'shop', subjectId: 'o1', attemptKey: 'a2', pathKey: 'shop:refused', reasonsJson: '[]', graphVersion: 'v1', sessionId: 's1', createdAt: T0 + 2 },
      status: '',
      error: '',
    })
  })
})

describe('ontologyStoreRuns.runs().countExecutions', () => {
  test('the calls of one submitted execution are one execution', async () => {
    const log = await runLog()
    await log.ledger('e1', 'succeeded', 2)
    await log.run('passed', 1)
    await log.run('passed', 2, { executionId: 'e1', applied: true })
    await log.run('passed', 3, { executionId: 'e1', applied: true })

    expect(await log.counted()).toEqual(['succeeded|passed|1'])
  })

  test('a submitted execution takes the route of its last check that changed the ledger', async () => {
    const log = await runLog()
    await log.ledger('e1', 'expired', 1)
    await log.run('passed', 1, { executionId: 'e1', applied: true })
    await log.run('refused', 2, { executionId: 'e1', applied: true })
    await log.run('passed', 3, { executionId: 'e1' })

    expect(await log.counted()).toEqual(['expired|refused|1'])
  })

  test('a submitted execution whose calls never changed the ledger takes the route of its last run', async () => {
    const log = await runLog()
    await log.ledger('e1', 'pending_confirmation', 1)
    await log.run('passed', 1, { executionId: 'e1' })
    await log.run('missed', 2, { executionId: 'e1' })

    expect(await log.counted()).toEqual(['pending_confirmation|missed|1'])
  })

  test('an attempt that stops at the same place again is one execution', async () => {
    const log = await runLog()
    await log.run('refused', 1)
    await log.run('refused', 2)
    await log.run('refused-elsewhere', 3)
    await log.run('refused', 4, { attempt: 'a2' })

    expect(await log.counted()).toEqual(['|refused-elsewhere|1', '|refused|2'])
  })

  test('an attempt that only ever passed its check is one execution', async () => {
    const log = await runLog()
    await log.run('passed', 1)
    await log.run('passed', 2)

    expect(await log.counted()).toEqual(['|passed|1'])
  })

  test('a passed check that a refusal follows is not counted by itself', async () => {
    const log = await runLog()
    await log.run('passed', 1)
    await log.run('refused', 2)

    expect(await log.counted()).toEqual(['|refused|1'])
  })

  test('a passed check whose attempt was refused before the window is not counted', async () => {
    const log = await runLog()
    await log.run('refused', 1)
    await log.run('passed', 100)

    expect(await log.counted(50)).toEqual([])
  })

  test('an execution whose ledger row is gone has no status', async () => {
    const log = await runLog()
    await log.run('passed', 1, { executionId: 'gone', applied: true })

    expect(await log.runs.countExecutions('shop', T0)).toEqual([{ status: null, pathKey: 'shop:passed', count: 1 }])
  })

  test('a submitted execution belongs to the time it was submitted, not to its later calls', async () => {
    const log = await runLog()
    await log.ledger('e1', 'succeeded', 10)
    await log.run('passed', 10, { executionId: 'e1', applied: true })
    await log.run('passed', 100, { executionId: 'e1', applied: true })

    expect(await log.counted(50)).toEqual([])
    expect(await log.counted(5)).toEqual(['succeeded|passed|1'])
  })

  test('the same ids under two agents are two executions', async () => {
    const log = await runLog()
    for (const agentId of ['agent_a', 'agent_b']) {
      await log.ledger('e1', 'succeeded', 1, { agentId })
      await log.run('passed', 1, { executionId: 'e1', applied: true, agentId })
      await log.run('refused', 2, { agentId })
    }

    expect(await log.counted()).toEqual(['succeeded|passed|2', '|refused|2'])
  })

  test('queries and other domains are left out', async () => {
    const log = await runLog()
    await log.run('answered', 1, { source: 'query', attempt: '' })
    await log.run('refused', 2, { domain: 'stock' })

    expect(await log.counted()).toEqual([])
  })
})

describe('ontologyStoreRuns.runs().countQueries', () => {
  test('counts every query call, from the tool and from code, by path', async () => {
    const log = await runLog()
    await log.run('answered', 1, { source: 'query', attempt: '' })
    await log.run('answered', 2, { source: 'query', attempt: '' })
    await log.run('answered', 3, { source: 'code', attempt: '' })
    await log.run('refused', 4)

    expect(await log.runs.countQueries('shop', T0)).toEqual({ 'shop:answered': 3 })
  })
})

describe('ontologyStoreRuns.runs().listRecentExecutions', () => {
  test('lists one run per execution, newest first, with the ledger\'s status and error', async () => {
    const log = await runLog()
    await log.run('refused', 1)
    const lastRefused = await log.run('refused', 2)
    const other = await log.run('refused', 3, { attempt: 'a2' })
    await log.ledger('e1', 'failed', 4, { error: '业务接口报错' })
    const submitted = await log.run('passed', 4, { executionId: 'e1', applied: true })

    expect(await log.recent(['refused', 'passed'])).toEqual([submitted, other, lastRefused])
    const [entry] = await log.runs.listRecentExecutions({ domain: 'shop', since: T0, pathKeys: ['shop:passed'], limit: 5 })
    expect(entry).toMatchObject({ status: 'failed', error: '业务接口报错' })
  })

  test('passes over a route an execution later left', async () => {
    const log = await runLog()
    await log.ledger('e1', 'succeeded', 1)
    await log.run('missed', 1, { executionId: 'e1' })
    await log.run('passed', 2, { executionId: 'e1', applied: true })

    expect(await log.recent(['missed'])).toEqual([])
  })

  test('reads on past a page of runs that stand for nothing, without missing or repeating one in the same millisecond', async () => {
    const log = await runLog(2)
    const oldest = await log.run('refused', 1, { attempt: 'a0' })
    let latest = ''
    for (let written = 0; written < 6; written += 1) latest = await log.run('refused', 9)

    expect(await log.recent(['refused'])).toEqual([latest, oldest])
  })

  test('with statuses keeps only the executions the ledger has at one of them', async () => {
    const log = await runLog()
    await log.ledger('e1', 'succeeded', 1)
    await log.ledger('e2', 'failed', 2)
    await log.run('passed', 1, { executionId: 'e1', applied: true })
    const failed = await log.run('passed', 2, { executionId: 'e2', applied: true, attempt: 'a2' })

    expect(await log.recent(['passed'], { statuses: ['failed'] })).toEqual([failed])
    expect(await log.recent(['passed'], { statuses: [] })).toEqual([])
  })

  test('stops at the limit, and lists nothing for no path', async () => {
    const log = await runLog()
    const runIds: string[] = []
    for (const at of [1, 2, 3, 4]) runIds.push(await log.run('refused', at, { attempt: `a${String(at)}` }))

    expect(await log.recent(['refused'], { limit: 2 })).toEqual([runIds[3], runIds[2]])
    expect(await log.recent([])).toEqual([])
  })

  test('lists as many executions as countExecutions counts', async () => {
    const log = await runLog()
    await log.run('passed', 1)
    await log.run('refused', 2)
    await log.run('passed', 3, { attempt: 'a2' })
    await log.ledger('e1', 'succeeded', 4)
    await log.run('passed', 4, { executionId: 'e1', applied: true, attempt: 'a3' })

    const counted = await log.runs.countExecutions('shop', T0)
    const listed = await log.recent(['passed', 'refused'], { limit: 50 })

    expect(counted.reduce((total, count) => total + count.count, 0)).toBe(3)
    expect(listed).toHaveLength(3)
    expect(counted).toContainEqual({ status: '', pathKey: 'shop:refused', count: 1 })
  })
})

describe('ontologyStoreRuns.runs().listRecentQueries', () => {
  test('lists the latest queries on the given paths, newest first', async () => {
    const log = await runLog()
    await log.run('answered', 1, { source: 'query', attempt: '' })
    const fromCode = await log.run('answered', 2, { source: 'code', attempt: '' })
    await log.run('missed', 3, { source: 'query', attempt: '' })

    const entries = await log.runs.listRecentQueries({ domain: 'shop', since: T0, pathKeys: ['shop:answered'], limit: 1 })

    expect(entries.map(entry => [entry.run.runId, entry.status, entry.error])).toEqual([[fromCode, '', '']])
  })
})

describe('ontologyStoreRuns.runs().deleteRunsBefore', () => {
  test('removes the oldest batch before the cutoff and keeps the paths', async () => {
    const log = await runLog()
    for (const at of [1, 2, 3, 50]) await log.run('refused', at, { attempt: `a${String(at)}` })

    const deleted = [await log.runs.deleteRunsBefore(T0 + 50, 2), await log.runs.deleteRunsBefore(T0 + 50, 2), await log.runs.deleteRunsBefore(T0 + 50, 2)]

    expect(deleted).toEqual([2, 1, 0])
    expect(await log.counted()).toEqual(['|refused|1'])
    expect(await log.runs.listPaths('shop')).toHaveLength(1)
  })
})
