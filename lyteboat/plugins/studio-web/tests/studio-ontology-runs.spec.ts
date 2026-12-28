import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { StudioOntologyPageEdge, StudioOntologyPageNode, StudioOntologyRunLine } from '@lyteboat/contracts/studio'
import { layoutStudioOntologyGraph, STUDIO_ONTOLOGY_DOMAIN_RINGS } from '../src/client/studio-ontology-graph-layout.ts'
import { buildStudioOntologyIndex, studioOntologyDomainScope, studioOntologyGraphContent, type StudioOntologyGraphContent } from '../src/client/studio-ontology-graph-scope.ts'
import {
  studioOntologyLineTraffic, studioOntologyRunLines, studioOntologyRunSince, studioOntologyRunWhen, studioOntologyTrafficBands, studioOntologyTrafficSigns, studioOntologyTrafficTotal,
  type StudioOntologyLineTraffic,
} from '../src/client/studio-ontology-run-traffic.ts'

function traffic({ execute, query, submitted }: { [Part in keyof StudioOntologyLineTraffic]?: Partial<StudioOntologyLineTraffic[Part]> }): StudioOntologyLineTraffic {
  return {
    execute: { passed: 0, refused: 0, missed: 0, ...execute },
    query: { passed: 0, refused: 0, missed: 0, ...query },
    submitted: { done: 0, waiting: 0, failed: 0, unknown: 0, ...submitted },
  }
}

function run(source: string, kind: string, target: string, counts: Parameters<typeof traffic>[0]): StudioOntologyRunLine {
  return { source, kind, target, ...traffic(counts) }
}

function runLines(...lines: StudioOntologyRunLine[]) {
  return studioOntologyRunLines({ recording: true, actions: [], queries: { answered: 0, not_found: 0, forbidden: 0, error: 0 }, lines })
}

function node(id: string, kind = 'rule'): StudioOntologyPageNode {
  return {
    id, kind, domain: 'order', domainLabel: 'order', label: id, aliases: [], description: '', location: '', fields: [],
    businessDictionary: null, confirm: null, guard: false, internal: false, tests: [],
  }
}

test('studioOntologyTrafficSigns takes the worst thing on the line', () => {
  assert.deepEqual(studioOntologyTrafficSigns('requires', traffic({ execute: { passed: 91, refused: 9 } })), { state: 'smooth', text: '' })
  assert.deepEqual(studioOntologyTrafficSigns('requires', traffic({ execute: { passed: 90, refused: 10 } })), { state: 'slow', text: '拒 10' })
  assert.deepEqual(studioOntologyTrafficSigns('submits_to', traffic({ submitted: { done: 9, waiting: 1 } })), { state: 'slow', text: '等确认 1' })
  assert.deepEqual(
    studioOntologyTrafficSigns('submits_to', traffic({ submitted: { waiting: 4, failed: 3, unknown: 2 } })), { state: 'broken', text: '失败 3　不明 2' })
})

test('studioOntologyTrafficSigns missing data marks only the source line', () => {
  const missed = traffic({ execute: { missed: 1 }, query: { passed: 50, missed: 2 } })

  assert.deepEqual(studioOntologyTrafficSigns('serves', missed), { state: 'broken', text: '没取到 3' })
  assert.equal(studioOntologyTrafficSigns('requires', missed).state, 'smooth')
  assert.equal(studioOntologyTrafficSigns('reads', missed).state, 'smooth')
})

test('studioOntologyTrafficBands scales fetching and executing lines apart, and draws a line nothing walked first', () => {
  const ends: Array<[string, string]> = [['a', 'requires'], ['b', 'requires'], ['c', 'requires'], ['d', 'serves'], ['e', 'requires']]
  const content: StudioOntologyGraphContent = {
    center: 'hub',
    items: ['hub', ...ends.map(([id]) => id)].map((id, at) => ({ type: 'definition', id, depth: at ? 1 : 0, node: node(id) })),
    lines: ends.map(([id, kind]) => ({ id: `${id}|${kind}|hub`, source: id, target: 'hub', kind, edgeIds: [`${id}|${kind}|hub`] })),
  }
  const { boxes, routes } = layoutStudioOntologyGraph(content, () => ({ width: 120, height: 44 }), STUDIO_ONTOLOGY_DOMAIN_RINGS)

  const bands = studioOntologyTrafficBands(routes, boxes, runLines(
    run('a', 'requires', 'hub', { execute: { passed: 20 } }), run('b', 'requires', 'hub', { execute: { passed: 10 } }),
    run('c', 'requires', 'hub', { execute: { passed: 4, refused: 5 } }), run('d', 'serves', 'hub', { query: { passed: 9000 } }),
  ))

  assert.deepEqual(
    bands.map(band => [band.line.source, band.state, band.width, band.label?.text ?? null]),
    [['e', 'idle', 5, null], ['a', 'smooth', 11, null], ['b', 'smooth', 8, null], ['c', 'slow', 5, '拒 5'], ['d', 'smooth', 11, null]])
})

test('studioOntologyLineTraffic adds up the lines folded into a pile', () => {
  const rules = Array.from({ length: 8 }, (_, at) => `rule_${at}`)
  const edges = rules.map((id): StudioOntologyPageEdge => ({ source: 'cancel', target: id, kind: 'requires', link: '', many: false }))
  const index = buildStudioOntologyIndex({
    version: 'v', domains: [], issues: [],
    nodes: [node('order', 'object'), node('cancel', 'action'), ...rules.map(id => node(id))],
    edges: [{ source: 'cancel', target: 'order', kind: 'applies_to', link: '', many: false }, ...edges],
  })
  const folded = studioOntologyGraphContent(index, studioOntologyDomainScope(index, 'order'), new Set()).lines.find(({ kind }) => kind === 'requires')
  assert.ok(folded)

  const added = studioOntologyLineTraffic(folded, runLines(
    run('cancel', 'requires', 'rule_0', { execute: { passed: 5 } }), run('cancel', 'requires', 'rule_7', { execute: { refused: 2 } })))

  assert.deepEqual(added?.execute, { passed: 5, refused: 2, missed: 0 })
})

test('studioOntologyLineTraffic belonging lines carry nothing', () => {
  const line = { id: 'guard|applies_to|order', source: 'guard', target: 'order', kind: 'applies_to', edgeIds: ['guard|applies_to|order'] }

  assert.equal(studioOntologyLineTraffic(line, runLines(run('guard', 'applies_to', 'order', { execute: { refused: 3 } }))), null)
})

test('studioOntologyTrafficTotal counts executions and queries', () => {
  assert.equal(studioOntologyTrafficTotal(traffic({ execute: { passed: 40 }, query: { passed: 197, missed: 3 } })), 240)
})

test('studioOntologyRunSince starts at local midnight of the first day', () => {
  const now = new Date(2026, 2, 2, 9, 30)

  assert.equal(studioOntologyRunSince('today', now), new Date(2026, 2, 2).getTime())
  assert.equal(studioOntologyRunSince('week', now), new Date(2026, 1, 24).getTime())
})

test('studioOntologyRunWhen counts calendar days', () => {
  const now = new Date(2026, 2, 2, 0, 30)

  assert.equal(studioOntologyRunWhen(new Date(2026, 2, 2, 0, 5).getTime(), now), '00:05')
  assert.equal(studioOntologyRunWhen(new Date(2026, 2, 1, 23, 50).getTime(), now), '昨天 23:50')
  assert.equal(studioOntologyRunWhen(new Date(2026, 1, 27, 8).getTime(), now), '3 天前')
})
