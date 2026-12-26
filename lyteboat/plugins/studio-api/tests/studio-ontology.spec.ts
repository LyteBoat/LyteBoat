/**
 * The ontology's endpoints: the page laid out from a graph built by hand, the
 * run tab's counts from a run log kept in memory, and what a Studio without
 * an ontology answers over a real listener.
 */
import { describe, expect, it } from 'vitest'
import type { JsonValue } from '@lyteboat/contracts'
import type {
  OntologyGraphEdgeData,
  OntologyGraphNodeData,
  OntologyRunEntry,
  OntologyRunPathEntry,
  OntologyRunRecentEntry,
  OntologyRunRecentQuery,
  OntologyRunStore,
} from '@lyteboat/contracts/ontology'
import type { StudioOntologyPageAnswer, StudioOntologyRecentRunsAnswer, StudioOntologyRunsAnswer } from '@lyteboat/contracts/studio'
import { OntologyGraph } from '@lyteboat/ontology'
import { TsCodeGraph } from '@lyteboat/ontology/code-graph'
import { studioOntologyPageOf } from '../src/studio-ontology-page.ts'
import { studioOntologyExecutionEnding, studioOntologyRecentActionRuns, studioOntologyRecentLineRuns, studioOntologyRuns } from '../src/studio-ontology-runs.ts'
import { studioFixture } from './studio-fixture.ts'

function node(nodeId: string, kind: string, extra: Partial<OntologyGraphNodeData> = {}): OntologyGraphNodeData {
  const [domain = '', ...rest] = nodeId.split('.')
  return {
    nodeId, kind, domain, name: rest.at(-1) ?? '', label: '', aliases: [], description: '', codeNodeId: '', codeKind: '',
    filePath: `${domain}/${kind}s.ts`, startLine: 3, endLine: 9, detail: {}, ...extra,
  }
}

function edge(sourceId: string, kind: string, targetId: string): OntologyGraphEdgeData {
  return { sourceId, targetId, kind, provenance: 'declared', line: 1 }
}

const field = (name: string, extra: { [key: string]: JsonValue } = {}): JsonValue => ({ name, type: 'str', required: true, description: '', ...extra })

/** An order domain: two objects joined by a link, a guard rule, an action through a gateway, a business dictionary entry a rule reads, and two tests. */
function orderGraph(): OntologyGraph {
  return new OntologyGraph({
    versionId: 'v1',
    root: '/srv/shop/ontology',
    domains: [{ name: 'order', label: '订单', description: '下单和取消' }],
    nodes: [
      node('order.Order', 'object', { label: '订单', aliases: ['单子'], detail: { fields: [field('order_id'), field('address', { fields: [field('city', { required: false })] })] } }),
      node('order.Parcel', 'object'),
      node('order.Order.parcels', 'link', { detail: { target: 'order.Parcel', many: true } }),
      node('order.no_parcel_shipped', 'rule', { detail: { guard: true, inputs: [field('order', { reference: { object: 'Order', id_label: '订单号' } })] } }),
      node('order.cancel_order', 'action', { detail: { confirm: true, fields: [field('reason', { choices: ['买错了', 7], many: true })] } }),
      node('order.cancel_window_hours', 'business_dictionary', { detail: { value: 24, unit: '小时', bounds: [1, 72] } }),
      node('order.shipping_fees', 'business_dictionary', { filePath: '', detail: { value: { east: 8 }, unit: '', bounds: null } }),
      node('order.OrderGateway', 'gateway', { detail: { internal: true } }),
      node('order.test_shipped_order_is_refused', 'test', { description: '已发货不能取消', filePath: 'order/tests/rules.spec.ts', startLine: 12 }),
      node('order.test_cancel_order', 'test', { filePath: 'order/tests/actions.spec.ts', startLine: 0 }),
    ],
    edges: [
      edge('order.Order', 'has_link', 'order.Order.parcels'),
      edge('order.Order.parcels', 'links_to', 'order.Parcel'),
      edge('order.no_parcel_shipped', 'applies_to', 'order.Order'),
      edge('order.no_parcel_shipped', 'reads', 'order.Order'),
      edge('order.no_parcel_shipped', 'reads', 'order.Order.parcels'),
      edge('order.no_parcel_shipped', 'reads', 'order.cancel_window_hours'),
      edge('order.cancel_order', 'applies_to', 'order.Order'),
      edge('order.cancel_order', 'requires', 'order.no_parcel_shipped'),
      edge('order.cancel_order', 'submits_to', 'order.OrderGateway'),
      edge('order.test_shipped_order_is_refused', 'covers', 'order.no_parcel_shipped'),
      edge('order.test_cancel_order', 'covers', 'order.cancel_order'),
    ],
    codeGraph: new TsCodeGraph({ nodes: [], edges: [] }),
  })
}

const pageNode = (page: StudioOntologyPageAnswer, id: string) => page.nodes.find(candidate => candidate.id === id)

describe('studioOntologyPageOf', () => {
  const page = studioOntologyPageOf(orderGraph(), [
    { code: 'W101', severity: 'warning', message: '规则没有测试', nodeId: 'order.Parcel', filePath: 'order/objects.ts', line: 0, hint: '补一条测试' },
  ])

  it('lists every definition but links and tests, under its domain\'s label, at its place under the root directory', () => {
    expect(page.version).toBe('v1')
    expect(page.domains).toEqual([{ name: 'order', label: '订单', description: '下单和取消' }])
    expect(page.nodes.map(({ id }) => id)).toEqual([
      'order.Order', 'order.Parcel', 'order.no_parcel_shipped', 'order.cancel_order', 'order.cancel_window_hours', 'order.shipping_fees', 'order.OrderGateway',
    ])
    expect(pageNode(page, 'order.Order')).toMatchObject({ kind: 'object', domainLabel: '订单', label: '订单', aliases: ['单子'], location: 'ontology/order/objects.ts:3', confirm: null, guard: false, internal: false })
    expect(pageNode(page, 'order.Parcel')?.label).toBe('Parcel')
    expect(pageNode(page, 'order.shipping_fees')?.location).toBe('')
    expect(pageNode(page, 'order.OrderGateway')?.internal).toBe(true)
  })

  it('lists a nested field after its parent as outer.inner, and a reference by the words for its id', () => {
    expect(pageNode(page, 'order.Order')?.fields).toEqual([
      { name: 'order_id', type: 'str', required: true, description: '', choices: [], many: false },
      { name: 'address', type: 'str', required: true, description: '', choices: [], many: false },
      { name: 'address.city', type: 'str', required: false, description: '', choices: [], many: false },
    ])
    expect(pageNode(page, 'order.no_parcel_shipped')).toMatchObject({ guard: true, fields: [{ name: 'order', type: '订单号' }] })
    expect(pageNode(page, 'order.cancel_order')).toMatchObject({ confirm: true, fields: [{ name: 'reason', choices: ['买错了', '7'], many: true }] })
  })

  it('joins the two edges through a link into one that keeps the link\'s name, and drops a read of the object a rule applies to', () => {
    expect(page.edges).toEqual([
      { source: 'order.Order', target: 'order.Parcel', kind: 'links_to', link: 'parcels', many: true },
      { source: 'order.no_parcel_shipped', target: 'order.Order', kind: 'applies_to', link: '', many: false },
      { source: 'order.no_parcel_shipped', target: 'order.Parcel', kind: 'reads', link: 'parcels', many: true },
      { source: 'order.no_parcel_shipped', target: 'order.cancel_window_hours', kind: 'reads', link: '', many: false },
      { source: 'order.cancel_order', target: 'order.Order', kind: 'applies_to', link: '', many: false },
      { source: 'order.cancel_order', target: 'order.no_parcel_shipped', kind: 'requires', link: '', many: false },
      { source: 'order.cancel_order', target: 'order.OrderGateway', kind: 'submits_to', link: '', many: false },
    ])
  })

  it('lists the tests that cover a definition, and for a business dictionary entry those of whatever reads it', () => {
    expect(pageNode(page, 'order.no_parcel_shipped')?.tests).toEqual([{ name: 'test_shipped_order_is_refused', description: '已发货不能取消', location: 'ontology/order/tests/rules.spec.ts:12' }])
    expect(pageNode(page, 'order.cancel_window_hours')?.tests.map(({ name }) => name)).toEqual(['test_shipped_order_is_refused', 'test_cancel_order'])
    expect(pageNode(page, 'order.Parcel')?.tests).toEqual([])
  })

  it('writes a scalar business dictionary value as text with its bounds, and a structure as JSON', () => {
    expect(pageNode(page, 'order.cancel_window_hours')?.businessDictionary).toEqual({ text: '24', scalar: true, unit: '小时', bounds: ['1', '72'] })
    expect(pageNode(page, 'order.shipping_fees')?.businessDictionary).toEqual({ text: '{\n  "east": 8\n}', scalar: false, unit: '', bounds: null })
    expect(pageNode(page, 'order.Order')?.businessDictionary).toBeNull()
  })

  it('places a finding at its file, without a line when it has none', () => {
    expect(page.issues).toEqual([{ code: 'W101', message: '规则没有测试', hint: '补一条测试', nodeId: 'order.Parcel', location: 'ontology/order/objects.ts' }])
  })
})

const CANCEL = 'order.cancel_order'
const RULE = 'order.no_parcel_shipped'
const steps = (ruleOutcome: string): string => JSON.stringify([[CANCEL, 'applies_to', 'order.Order', 'passed'], [CANCEL, 'requires', RULE, ruleOutcome]])

function path(pathKey: string, extra: Partial<OntologyRunPathEntry> = {}): OntologyRunPathEntry {
  return { pathKey, domain: 'order', entryId: CANCEL, checkOutcome: 'passed', stoppedAt: '', stepsJson: steps('passed'), ...extra }
}

function run(runId: string, pathKey: string, createdAt: number, extra: Partial<OntologyRunEntry> = {}): OntologyRunEntry {
  return {
    agentId: 'desk', runId, source: 'execute', event: 'submit', executionId: '', applied: false, domain: 'order', subjectId: 'o-1', attemptKey: runId,
    pathKey, reasonsJson: '[]', graphVersion: 'v1', sessionId: 's-1', createdAt, ...extra,
  }
}

/** A run log in memory. Each execution run stands for one execution; `ledger` holds the status of those that were submitted. */
class MemoryRunStore implements OntologyRunStore {
  private readonly entries: OntologyRunEntry[] = []
  private readonly paths = new Map<string, OntologyRunPathEntry>()

  constructor(private readonly ledger: Readonly<Record<string, { status: string | null; error?: string }>> = {}) {}

  appendRun(entry: OntologyRunEntry, taken: OntologyRunPathEntry): Promise<void> {
    this.entries.push(entry)
    this.paths.set(taken.pathKey, taken)
    return Promise.resolve()
  }

  listPaths(domain: string): Promise<OntologyRunPathEntry[]> {
    return Promise.resolve([...this.paths.values()].filter(taken => taken.domain === domain))
  }

  countExecutions(domain: string, since: number): Promise<{ status: string | null; pathKey: string; count: number }[]> {
    const counts = new Map<string, { status: string | null; pathKey: string; count: number }>()
    for (const entry of this.runsOf(domain, since, 'execute')) {
      const status = this.statusOf(entry)
      const countKey = JSON.stringify([status, entry.pathKey])
      counts.set(countKey, { status, pathKey: entry.pathKey, count: (counts.get(countKey)?.count ?? 0) + 1 })
    }
    return Promise.resolve([...counts.values()])
  }

  countQueries(domain: string, since: number): Promise<Record<string, number>> {
    const counts: Record<string, number> = {}
    for (const entry of this.runsOf(domain, since, 'query')) counts[entry.pathKey] = (counts[entry.pathKey] ?? 0) + 1
    return Promise.resolve(counts)
  }

  listRecentExecutions(recentQuery: OntologyRunRecentQuery): Promise<OntologyRunRecentEntry[]> {
    const { statuses } = recentQuery
    return Promise.resolve(this.recent(recentQuery, 'execute').filter(({ status }) => statuses === undefined || (status !== null && statuses.includes(status))).slice(0, recentQuery.limit))
  }

  listRecentQueries(recentQuery: Omit<OntologyRunRecentQuery, 'statuses'>): Promise<OntologyRunRecentEntry[]> {
    return Promise.resolve(this.recent(recentQuery, 'query').slice(0, recentQuery.limit))
  }

  deleteRunsBefore(): Promise<number> {
    return Promise.resolve(0)
  }

  private statusOf(entry: OntologyRunEntry): string | null {
    return entry.executionId === '' ? '' : this.ledger[entry.executionId]?.status ?? null
  }

  private runsOf(domain: string, since: number, source: string): OntologyRunEntry[] {
    return this.entries.filter(entry => entry.domain === domain && entry.createdAt >= since && (entry.source === 'execute') === (source === 'execute'))
  }

  private recent({ domain, since, pathKeys }: Omit<OntologyRunRecentQuery, 'statuses'>, source: string): OntologyRunRecentEntry[] {
    return this.runsOf(domain, since, source)
      .filter(entry => pathKeys.includes(entry.pathKey))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(entry => ({ run: entry, status: source === 'execute' ? this.statusOf(entry) : null, error: this.ledger[entry.executionId]?.error ?? '' }))
  }
}

/** Two done, one failed at the gateway, two refused by the rule, one missing a fact, one whose ledger row is gone; two queries. */
async function runStore(): Promise<MemoryRunStore> {
  const store = new MemoryRunStore({ 'e-1': { status: 'succeeded', error: '接着上一次重试' }, 'e-2': { status: 'succeeded' }, 'e-3': { status: 'failed', error: '网关超时' } })
  const passed = path('p-pass')
  const refused = path('p-refused', { checkOutcome: 'refused', stoppedAt: RULE, stepsJson: steps('refused') })
  const missed = path('p-missed', { checkOutcome: 'missed', stoppedAt: RULE, stepsJson: steps('missed') })
  await store.appendRun(run('r-1', 'p-pass', 100, { executionId: 'e-1' }), passed)
  await store.appendRun(run('r-2', 'p-pass', 200, { executionId: 'e-2' }), passed)
  await store.appendRun(run('r-3', 'p-pass', 300, { executionId: 'e-3' }), passed)
  await store.appendRun(run('r-4', 'p-refused', 400, { reasonsJson: JSON.stringify([['order.other_rule', '别的原因'], [RULE, '包裹已发出']]) }), refused)
  await store.appendRun(run('r-5', 'p-refused', 500, { reasonsJson: JSON.stringify([['', '订单不能取消']]) }), refused)
  await store.appendRun(run('r-6', 'p-missed', 600), missed)
  await store.appendRun(run('r-7', 'p-pass', 700, { executionId: 'e-gone' }), passed)
  await store.appendRun(run('q-1', 'p-query', 800, { source: 'query', event: 'query' }), path('p-query', { entryId: RULE, checkOutcome: 'answered', stepsJson: JSON.stringify([[RULE, 'applies_to', 'order.Order', 'passed']]) }))
  await store.appendRun(run('q-2', 'p-query-refused', 900, { source: 'code', event: 'query', reasonsJson: JSON.stringify([[RULE, '不是你的订单']]) }), path('p-query-refused', { entryId: CANCEL, checkOutcome: 'forbidden', stoppedAt: RULE, stepsJson: steps('refused') }))
  return store
}

describe('studioOntologyRuns', () => {
  it('ends an execution by the ledger\'s status, and by its check where the ledger does not decide', () => {
    expect(studioOntologyExecutionEnding('succeeded', 'passed')).toBe('done')
    expect(studioOntologyExecutionEnding('submitting', 'passed')).toBe('unknown')
    expect(studioOntologyExecutionEnding('cancelled', 'refused')).toBe('dropped')
    expect(studioOntologyExecutionEnding('expired', 'refused')).toBe('refused')
    expect(studioOntologyExecutionEnding('', 'missed')).toBe('missed')
    expect(studioOntologyExecutionEnding('', 'passed')).toBe('dropped')
    expect(studioOntologyExecutionEnding(null, 'refused')).toBe('unknown')
  })

  it('counts executions by ending and by line, queries apart, and what reached the gateway on the action\'s line to it', async () => {
    const runs = await studioOntologyRuns(await runStore(), orderGraph(), 'order', 0)

    expect(runs).toEqual<StudioOntologyRunsAnswer>({
      recording: true,
      actions: [{ action: CANCEL, counts: { done: 2, refused: 2, missed: 1, waiting: 0, failed: 1, unknown: 1, dropped: 0 }, refusedBy: [{ node: RULE, count: 2 }] }],
      queries: { answered: 1, not_found: 0, forbidden: 1, error: 0 },
      lines: [
        { source: CANCEL, kind: 'applies_to', target: 'order.Order', execute: { passed: 7, refused: 0, missed: 0 }, query: { passed: 1, refused: 0, missed: 0 }, submitted: null },
        { source: CANCEL, kind: 'requires', target: RULE, execute: { passed: 4, refused: 2, missed: 1 }, query: { passed: 0, refused: 1, missed: 0 }, submitted: null },
        { source: CANCEL, kind: 'submits_to', target: 'order.OrderGateway', execute: { passed: 0, refused: 0, missed: 0 }, query: { passed: 0, refused: 0, missed: 0 }, submitted: { done: 2, waiting: 0, failed: 1, unknown: 1 } },
        { source: RULE, kind: 'applies_to', target: 'order.Order', execute: { passed: 0, refused: 0, missed: 0 }, query: { passed: 1, refused: 0, missed: 0 }, submitted: null },
      ],
    })
  })

  it('leaves out the runs before since, and answers zeros for a domain without runs', async () => {
    const store = await runStore()

    expect((await studioOntologyRuns(store, orderGraph(), 'order', 650)).actions).toEqual([{ action: CANCEL, counts: { done: 0, refused: 0, missed: 0, waiting: 0, failed: 0, unknown: 1, dropped: 0 }, refusedBy: [] }])
    expect(await studioOntologyRuns(store, orderGraph(), 'billing', 0)).toEqual({ recording: true, actions: [], queries: { answered: 0, not_found: 0, forbidden: 0, error: 0 }, lines: [] })
  })

  it('lists an action\'s latest five executions with their endings, and no reason on one that is done', async () => {
    const recent = await studioOntologyRecentActionRuns(await runStore(), 'order', 0, CANCEL)

    expect(recent.map(({ runId, ending, reason }) => [runId, ending, reason])).toEqual([
      ['r-7', 'unknown', ''], ['r-6', 'missed', ''], ['r-5', 'refused', '订单不能取消'], ['r-4', 'refused', '别的原因'], ['r-3', 'failed', '网关超时'],
    ])
    expect(recent[2]).toEqual({ runId: 'r-5', source: 'execute', target: CANCEL, subjectId: 'o-1', ending: 'refused', stoppedAt: RULE, reason: '订单不能取消', at: 500 })
  })

  it('lists the runs that did not get through a line, queries among them, with the reason of the rule at its end', async () => {
    const recent = await studioOntologyRecentLineRuns(await runStore(), 'order', 0, { source: CANCEL, kind: 'requires', target: RULE })

    expect(recent.map(({ runId, source, ending, reason }) => [runId, source, ending, reason])).toEqual([
      ['q-2', 'code', 'forbidden', '不是你的订单'], ['r-6', 'execute', 'missed', ''], ['r-5', 'execute', 'refused', '订单不能取消'], ['r-4', 'execute', 'refused', '包裹已发出'],
    ])
  })

  it('lists on a line to a gateway the executions handed over and not done', async () => {
    const recent = await studioOntologyRecentLineRuns(await runStore(), 'order', 0, { source: CANCEL, kind: 'submits_to', target: 'order.OrderGateway' })

    expect(recent.map(({ runId, ending, reason }) => [runId, ending, reason])).toEqual([['r-3', 'failed', '网关超时']])
  })
})

describe('the ontology endpoints of a Studio without an ontology', () => {
  it('answer an empty page, no recording, no recent runs, and no execution to decide', async () => {
    const studio = await studioFixture()
    const viewer = await studio.login('vera', 'pw-vera')
    const admin = await studio.login('root', 'pw-root')

    const page = await studio.call('GET', 'ontology/page', { token: viewer })
    const runs = await studio.call('GET', 'ontology/runs?domain=order&since=0', { token: viewer })
    const recent = await studio.call('GET', 'ontology/runs/recent?domain=order&since=0&action=order.cancel_order', { token: viewer })
    const confirmed = await studio.call('POST', 'agents/alpha/ontology/executions/e-1/confirm', { token: admin, body: {} })

    expect(page.body).toEqual<StudioOntologyPageAnswer>({ version: '', domains: [], nodes: [], edges: [], issues: [] })
    expect(runs.body).toMatchObject({ recording: false, actions: [], lines: [] })
    expect(recent.body).toEqual<StudioOntologyRecentRunsAnswer>({ runs: [] })
    expect(confirmed.status).toBe(404)
  })

  it('refuse a query without a domain or a time, a call without a sign-in, and a viewer\'s decision', async () => {
    const studio = await studioFixture()
    const viewer = await studio.login('vera', 'pw-vera')

    expect((await studio.call('GET', 'ontology/runs?since=0', { token: viewer })).status).toBe(400)
    expect((await studio.call('GET', 'ontology/runs?domain=order&since=yesterday', { token: viewer })).status).toBe(400)
    expect((await studio.call('GET', 'ontology/page')).status).toBe(401)
    expect((await studio.call('POST', 'agents/alpha/ontology/executions/e-1/cancel', { token: viewer, body: {} })).status).toBe(403)
  })
})
