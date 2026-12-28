import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { StudioOntologyPageEdge, StudioOntologyPageNode, StudioOntologyPageAnswer } from '@lyteboat/contracts/studio'
import { layoutStudioOntologyGraph, STUDIO_ONTOLOGY_DOMAIN_RINGS, rerouteStudioOntologyLines, type StudioOntologyBoxSize } from '../src/client/studio-ontology-graph-layout.ts'
import {
  buildStudioOntologyIndex, studioOntologyDomainScope, studioOntologyEgoScope, studioOntologyGraphContent, type StudioOntologyGraphContent,
} from '../src/client/studio-ontology-graph-scope.ts'

function node(id: string, kind: string, domain = 'library'): StudioOntologyPageNode {
  return { id, kind, domain, domainLabel: domain, label: id, aliases: [], description: '', location: '', fields: [], businessDictionary: null, confirm: null, guard: false, internal: false, tests: [] }
}

function edge(source: string, kind: string, target: string): StudioOntologyPageEdge {
  return { source, target, kind, link: '', many: false }
}

function index(nodes: StudioOntologyPageNode[], edges: StudioOntologyPageEdge[]) {
  const view: StudioOntologyPageAnswer = { version: 'v', domains: [], nodes, edges, issues: [] }
  return buildStudioOntologyIndex(view)
}

const lending = index(
  [node('book', 'object'), node('lend', 'action'), node('in_stock', 'rule'), node('left', 'calculation'), node('limit', 'business_dictionary'),
    node('reader', 'object', 'people'), node('unused', 'business_dictionary')],
  [edge('lend', 'applies_to', 'book'), edge('in_stock', 'applies_to', 'book'), edge('lend', 'requires', 'in_stock'),
    edge('in_stock', 'reads', 'left'), edge('left', 'reads', 'limit'), edge('book', 'links_to', 'reader')],
)

test('studioOntologyEgoScope stops after two steps each way', () => {
  const scope = studioOntologyEgoScope(lending, 'lend', false)

  assert.deepEqual(Object.fromEntries(scope.depths), { lend: 0, book: 1, in_stock: 1, reader: 2, left: 2 })
})

test('studioOntologyEgoScope expanded walks to the end', () => {
  const scope = studioOntologyEgoScope(lending, 'lend', true)

  assert.equal(scope.depths.get('limit'), 3)
})

test('studioOntologyEgoScope does not turn back at a shared object', () => {
  const scope = studioOntologyEgoScope(lending, 'reader', true)

  assert.equal(scope.depths.has('left'), false)
})

test('studioOntologyDomainScope keeps linked foreign and unlinked own definitions', () => {
  const scope = studioOntologyDomainScope(lending, 'library')

  assert.equal(scope.center, 'book')
  assert.equal(scope.depths.get('reader'), 1)
  assert.equal(scope.depths.has('unused'), true)
})

test('studioOntologyGraphContent unknown kinds still draw', () => {
  const extended = index([node('book', 'object'), node('x', 'brand_new')], [edge('x', 'brand_new_edge', 'book')])

  const content = studioOntologyGraphContent(extended, studioOntologyDomainScope(extended, 'library'), new Set())

  assert.deepEqual(content.lines.map(line => line.kind), ['brand_new_edge'])
})

const crowdedRules = Array.from({ length: 24 }, (_, at) => `rule_${at}`)
const crowded = index(
  [node('book', 'object'), ...crowdedRules.map(id => node(id, 'rule'))],
  crowdedRules.map(id => edge(id, 'applies_to', 'book')),
)

test('studioOntologyGraphContent piles up more than six of a kind', () => {
  const content = studioOntologyGraphContent(crowded, studioOntologyDomainScope(crowded, 'library'), new Set())

  assert.equal(content.items.length, 2)
  const [, pile] = content.items
  assert.equal(pile?.type === 'pile' && pile.count, 24)
  assert.equal(content.lines.length, 1)
})

test('layoutStudioOntologyGraph opened pile has no overlapping boxes', () => {
  const scope = studioOntologyDomainScope(crowded, 'library')
  const pile = studioOntologyGraphContent(crowded, scope, new Set()).items[1]?.id ?? ''
  const content = studioOntologyGraphContent(crowded, scope, new Set([pile]))

  const layout = layoutStudioOntologyGraph(content, () => ({ width: 160, height: 44 }), STUDIO_ONTOLOGY_DOMAIN_RINGS)

  const boxes = [...layout.boxes.values()]
  const overlapping = boxes.flatMap((a, at) => boxes.slice(at + 1).filter(b => Math.abs(a.x - b.x) < 160 && Math.abs(a.y - b.y) < 44))
  assert.equal(boxes.length, 26)
  assert.deepEqual(overlapping, [])
})

/** 五圈以内、每圈最多 12 个框，框宽 64 到 256，外圈的框各连里圈一个，另加随机的连线。同一个种子每次造出同一张图。 */
function randomGraph(seed: number): { content: StudioOntologyGraphContent; sizeOf: (id: string) => StudioOntologyBoxSize } {
  let state = seed
  const random = () => {
    state = (state * 48271) % 2147483647
    return state / 2147483647
  }
  for (let skip = 0; skip < 4; skip += 1) random()
  const content: StudioOntologyGraphContent = {
    center: 'hub', items: [{ type: 'definition', id: 'hub', depth: 0, node: node('hub', 'object') }], lines: [],
  }
  const rings = 1 + Math.floor(random() * 5)
  let inner = ['hub']
  for (let depth = 1; depth <= rings; depth += 1) {
    const ids = Array.from({ length: 1 + Math.floor(random() * 12) }, (_, at) => `${depth}_${at}`)
    for (const id of ids) {
      content.items.push({ type: 'definition', id, depth, node: node(id, 'rule') })
      content.lines.push({ id, source: id, target: inner[Math.floor(random() * inner.length)] ?? 'hub', kind: 'reads', edgeIds: [id] })
    }
    inner = ids
  }
  const anyId = () => content.items[Math.floor(random() * content.items.length)]?.id ?? 'hub'
  content.items.forEach((_, at) => {
    const line = { id: `extra_${at}`, source: anyId(), target: anyId(), kind: 'reads', edgeIds: [`extra_${at}`] }
    if (line.source !== line.target) content.lines.push(line)
  })
  const sizes = new Map(content.items.map(item => [item.id, { width: 64 + Math.floor(random() * 49) * 4, height: item.id.length % 2 ? 44 : 52 }]))
  return { content, sizeOf: id => sizes.get(id) ?? { width: 0, height: 0 } }
}

test('layoutStudioOntologyGraph mixed name lengths never overlap', () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const { content, sizeOf } = randomGraph(seed)

    const boxes = [...layoutStudioOntologyGraph(content, sizeOf, STUDIO_ONTOLOGY_DOMAIN_RINGS).boxes.values()]

    const overlapping = boxes.flatMap((a, at) => boxes.slice(at + 1).filter(b =>
      Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2))
    assert.deepEqual(overlapping, [], `seed ${seed}`)
  }
})

test('rerouteStudioOntologyLines only lines on the moved box follow', () => {
  const content = studioOntologyGraphContent(lending, studioOntologyDomainScope(lending, 'library'), new Set())
  const { boxes, routes } = layoutStudioOntologyGraph(content, () => ({ width: 120, height: 44 }), STUDIO_ONTOLOGY_DOMAIN_RINGS)
  const lend = boxes.get('lend')
  assert.ok(lend)
  const moved = new Map([['lend', { x: lend.x + 300, y: lend.y }]])

  const rerouted = rerouteStudioOntologyLines(routes, new Map([...boxes, ['lend', { ...lend, x: lend.x + 300 }]]), moved)

  const changed = rerouted.filter((route, at) => route !== routes[at]).map(({ line }) => line.id)
  assert.deepEqual(changed, ['lend|applies_to|book', 'lend|requires|in_stock'])
})
