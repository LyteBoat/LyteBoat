import { expect, test } from 'vitest'
import type { OntologyGraphNodeData, OntologyRunCheckOutcome, OntologyRunEntry, OntologyRunPathEntry, OntologyRunStore } from '@lyteboat/contracts/ontology'
import { OntologyGraph } from '@lyteboat/ontology'
import { TsCodeGraph } from '../src/code-graph/ts-code-graph.ts'
import { OntologyRunCall, OntologyRunRecorder } from '../src/ontology-run-recorder.ts'

const BORROW = 'library.BorrowBook'
const SOURCE = 'library.MemberSource'
const MEMBER = 'library.Member'
const LOANS = 'library.Member.loans'

function nodeOf(nodeId: string, kind: string, detail: OntologyGraphNodeData['detail'] = {}): OntologyGraphNodeData {
  return { nodeId, kind, domain: 'library', name: nodeId.split('.').at(-1) ?? '', label: '', aliases: [], description: '', codeNodeId: '', codeKind: '', filePath: '', startLine: 0, endLine: 0, detail }
}

function libraryGraph(): OntologyGraph {
  return new OntologyGraph({
    versionId: 'v1',
    root: '/ontology',
    domains: [{ name: 'library', label: '图书馆', description: '' }],
    nodes: [nodeOf(BORROW, 'action'), nodeOf(MEMBER, 'object'), nodeOf(SOURCE, 'provider'), nodeOf(LOANS, 'link', { target: 'library.Loan' })],
    edges: [],
    codeGraph: new TsCodeGraph({ nodes: [], edges: [] }),
  })
}

/** Takes rows only: the recorder uses none of the store's reads. */
class MemoryRunStore implements Pick<OntologyRunStore, 'appendRun'> {
  readonly written: [OntologyRunEntry, OntologyRunPathEntry][] = []
  isBroken = false

  async appendRun(run: OntologyRunEntry, path: OntologyRunPathEntry): Promise<void> {
    if (this.isBroken) throw new RangeError('读者 M-1 写不进去')
    this.written.push([run, path])
  }
}

function runStoreOf(memory: MemoryRunStore): OntologyRunStore {
  // The recorder only appends; the listing half of the store is never reached.
  return memory as unknown as OntologyRunStore
}

function callOf(outcome: OntologyRunCheckOutcome, subjectId = 'M-1', entryId = BORROW): OntologyRunCall {
  const call = new OntologyRunCall('execute', 'validate', entryId, subjectId, 's1')
  call.outcome = outcome
  return call
}

async function recorded(...calls: OntologyRunCall[]): Promise<[OntologyRunEntry, OntologyRunPathEntry][]> {
  const store = new MemoryRunStore()
  const recorder = new OntologyRunRecorder(libraryGraph(), 'a', runStoreOf(store))
  for (const call of calls) await recorder.recording(call, async () => undefined)
  await recorder.drain()
  return store.written
}

test('recording writes the run and the path it took', async () => {
  const call = callOf('refused')
  call.reasons = [['library.no_overdue_loan', '有逾期']]
  call.trace.addRead(SOURCE, 'serves', MEMBER, { found: true })
  call.trace.addRead(BORROW, 'reads', LOANS, { found: true })
  call.trace.stop('library.no_overdue_loan', { missed: false })

  const [[run, path] = []] = await recorded(call)

  expect(run).toMatchObject({ agentId: 'a', domain: 'library', subjectId: 'M-1', source: 'execute', event: 'validate', graphVersion: 'v1', sessionId: 's1', applied: false })
  expect(JSON.parse(run?.reasonsJson ?? '')).toEqual([['library.no_overdue_loan', '有逾期']])
  expect(path).toMatchObject({ entryId: BORROW, checkOutcome: 'refused', stoppedAt: 'library.no_overdue_loan' })
  expect(JSON.parse(path?.stepsJson ?? '')).toEqual([[BORROW, 'reads', 'library.Loan', 'passed'], [SOURCE, 'serves', MEMBER, 'passed']])
})

test('recording the same route shares a path key whatever the subject, and an attempt key only for the same subject', async () => {
  const written = await recorded(callOf('passed'), callOf('passed', 'M-2'), callOf('passed'))
  const [first, second, third] = written.map(([run]) => run)

  expect(first?.pathKey).toBe(second?.pathKey)
  expect(first?.attemptKey).not.toBe(second?.attemptKey)
  expect(first?.attemptKey).toBe(third?.attemptKey)
  expect(first?.runId).not.toBe(third?.runId)
})

test('recording a call that did not go through and named no stop blames the entry', async () => {
  const [[, path] = []] = await recorded(callOf('missed'))

  expect(path?.stoppedAt).toBe(BORROW)
})

test('recording leaves out a call that checked nothing and a call whose entry the graph does not have', async () => {
  expect(await recorded(callOf(''), callOf('passed', 'M-1', 'library.NoSuchAction'))).toEqual([])
})

test('recording a call with a ledger id writes a row even when nothing was checked', async () => {
  const call = callOf('')
  call.executionId = 'e1'
  call.applied = true

  const [[run, path] = []] = await recorded(call)

  expect(run).toMatchObject({ executionId: 'e1', applied: true })
  expect(path).toMatchObject({ checkOutcome: '', stoppedAt: '' })
})

test('recording a query keeps no attempt key and a long subject id is cut to the column length', async () => {
  const call = new OntologyRunCall('query', 'query', BORROW, 'M'.repeat(300), 's1')
  call.outcome = 'answered'

  const [[run] = []] = await recorded(call)

  expect(run?.attemptKey).toBe('')
  expect(run?.subjectId).toHaveLength(255)
})

test('recording a call that broke off after it began fetching rethrows the error and writes where it stopped', async () => {
  const store = new MemoryRunStore()
  const recorder = new OntologyRunRecorder(libraryGraph(), 'a', runStoreOf(store))

  await expect(recorder.recording(callOf(''), call => call.trace.fetching(SOURCE, MEMBER, async () => { throw new RangeError('超时') }))).rejects.toThrow(RangeError)
  await recorder.drain()

  const [[run, path] = []] = store.written
  expect(path).toMatchObject({ checkOutcome: 'missed', stoppedAt: SOURCE })
  expect(JSON.parse(run?.reasonsJson ?? '')).toEqual([[SOURCE, '中途断了：RangeError']])
})

test('recording a query that broke off counts as an error, and one that had not begun leaves nothing', async () => {
  const store = new MemoryRunStore()
  const recorder = new OntologyRunRecorder(libraryGraph(), 'a', runStoreOf(store))
  const query = new OntologyRunCall('query', 'query', MEMBER, 'M-1')

  await expect(recorder.recording(query, call => call.trace.fetching(SOURCE, MEMBER, async () => { throw new Error('断了') }))).rejects.toThrow('断了')
  await expect(recorder.recording(callOf(''), async () => { throw new Error('还没开始') })).rejects.toThrow('还没开始')
  await recorder.drain()

  expect(store.written.map(([, path]) => path.checkOutcome)).toEqual(['error'])
})

test('a failed write is reported without business ids and does not fail the call', async () => {
  const store = new MemoryRunStore()
  store.isBroken = true
  const warnings: string[] = []
  const recorder = new OntologyRunRecorder(libraryGraph(), 'a', runStoreOf(store), { warn: message => warnings.push(message) })

  await expect(recorder.recording(callOf('passed'), async () => 'done')).resolves.toBe('done')
  await recorder.drain()

  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toContain('RangeError')
  expect(warnings[0]).not.toContain('M-1')
})

test('a recorder without a store writes nothing and still returns what the call returned', async () => {
  const recorder = new OntologyRunRecorder(libraryGraph())

  await expect(recorder.recording(callOf('passed'), async () => 7)).resolves.toBe(7)
  await recorder.drain()
})
