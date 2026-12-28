import { expect, test } from 'vitest'
import type { FlywheelInsightPath, FlywheelInsightPathNode, FlywheelInsightTransition } from '@lyteboat/contracts/flywheel'
import { studioInsightFlowLayout } from '../src/client/studio-insight-path-flow-layout.ts'

function nodeOf(step: number, capabilityId: string, mean: number | null = 4, contextLossCount = 0, scoredCount = mean === null ? 0 : 1): FlywheelInsightPathNode {
  return { step, capabilityId, name: capabilityId.toUpperCase(), scoredCount, mean, contextLossCount }
}

function pathOf(sessionCount: number, nodes: FlywheelInsightPathNode[]): FlywheelInsightPath {
  return { pathKey: nodes.map(node => node.capabilityId).join('>'), label: nodes.map(node => node.name).join(' → '), sessionCount, nodes }
}

function transitionOf(fromCapabilityId: string, toCapabilityId: string, baselineDelta: number | null): FlywheelInsightTransition {
  const scores = { totalCount: 1, scoredCount: 1, unscoredCount: 0, mean: 4, lowCount: 0 }
  return { fromCapabilityId, fromName: fromCapabilityId, toCapabilityId, toName: toCapabilityId, scores, targetBaseline: scores, baselineDelta, contextLossCount: 0 }
}

test('the flow chart puts each step in a column, a column\'s nodes from the most sessions down, and adds up the paths that share a node', () => {
  const layout = studioInsightFlowLayout([
    pathOf(5, [nodeOf(1, 'a', 4, 0, 5), nodeOf(2, 'b', 2.5, 2, 5)]),
    pathOf(3, [nodeOf(1, 'a', 3, 0, 3), nodeOf(2, 'c', 4.5, 0, 3)]),
    pathOf(1, [nodeOf(1, 'a', null), nodeOf(2, 'd', null)]),
  ], [transitionOf('a', 'b', -1), transitionOf('a', 'c', 0.6)])

  expect(layout).toMatchObject({ steps: 2, width: 434, height: 192 })
  expect(layout.nodes).toEqual([
    { key: '0:a', capabilityId: 'a', name: 'A', sessions: 9, mean: 3.625, contextLossCount: 0, x: 0, y: 28 },
    { key: '1:b', capabilityId: 'b', name: 'B', sessions: 5, mean: 2.5, contextLossCount: 2, x: 274, y: 28 },
    { key: '1:c', capabilityId: 'c', name: 'C', sessions: 3, mean: 4.5, contextLossCount: 0, x: 274, y: 84 },
    { key: '1:d', capabilityId: 'd', name: 'D', sessions: 1, mean: null, contextLossCount: 0, x: 274, y: 140 },
  ])
})

test('the flow chart tones an edge by lost context first, then by a score that rose after the switch, and lists the plain ones first', () => {
  const layout = studioInsightFlowLayout([
    pathOf(5, [nodeOf(1, 'a'), nodeOf(2, 'b', 2.5, 2)]),
    pathOf(3, [nodeOf(1, 'a'), nodeOf(2, 'c')]),
    pathOf(1, [nodeOf(1, 'a'), nodeOf(2, 'd')]),
  ], [transitionOf('a', 'b', 0.9), transitionOf('a', 'c', 0.5), transitionOf('a', 'd', 0.4)])

  expect(layout.edges.map(edge => ({ key: edge.key, sessions: edge.sessions, contextLossCount: edge.contextLossCount, tone: edge.tone }))).toEqual([
    { key: '0:a->1:d', sessions: 1, contextLossCount: 0, tone: 'neutral' },
    { key: '0:a->1:b', sessions: 5, contextLossCount: 2, tone: 'loss' },
    { key: '0:a->1:c', sessions: 3, contextLossCount: 0, tone: 'gain' },
  ])
  expect(layout.edges[1]?.from.key).toBe('0:a')
  expect(layout.edges[1]?.to.key).toBe('1:b')
})

test('the flow chart is empty when no path has two steps', () => {
  const empty = { width: 0, height: 0, steps: 0, nodes: [], edges: [] }

  expect(studioInsightFlowLayout([], [])).toEqual(empty)
  expect(studioInsightFlowLayout([pathOf(4, [nodeOf(1, 'a')]), pathOf(2, [nodeOf(1, 'b')])], [])).toEqual(empty)
})

test('the flow chart draws the first four steps of a longer path', () => {
  const layout = studioInsightFlowLayout([pathOf(2, ['a', 'b', 'c', 'd', 'e'].map((id, index) => nodeOf(index + 1, id)))], [])

  expect(layout.steps).toBe(4)
  expect(layout.nodes.map(node => node.key)).toEqual(['0:a', '1:b', '2:c', '3:d'])
  expect(layout.edges).toHaveLength(3)
  expect(layout.width).toBe(982)
})

test('the flow chart keeps the six busiest nodes of a column, and drops the edges of the rest', () => {
  const layout = studioInsightFlowLayout(Array.from({ length: 8 }, (_, index) => pathOf(index + 1, [nodeOf(1, 'start'), nodeOf(2, `next-${String(index + 1)}`)])), [])

  expect(layout.nodes.filter(node => node.key.startsWith('1:')).map(node => node.sessions)).toEqual([8, 7, 6, 5, 4, 3])
  expect(layout.edges.map(edge => edge.sessions).toSorted((a, b) => a - b)).toEqual([3, 4, 5, 6, 7, 8])
  expect(layout.nodes[0]).toMatchObject({ key: '0:start', sessions: 36 })
  expect(layout.height).toBe(28 + 5 * 56 + 44 + 8)
})

test('a capability used twice in a row is a node at each step, with an edge between them that takes no tone from a switch', () => {
  const layout = studioInsightFlowLayout([pathOf(3, [nodeOf(1, 'a'), nodeOf(2, 'a', 2, 1), nodeOf(3, 'b')])], [transitionOf('a', 'b', 0.9)])

  expect(layout.nodes.map(node => [node.key, node.sessions, node.mean])).toEqual([['0:a', 3, 4], ['1:a', 3, 2], ['2:b', 3, 4]])
  expect(layout.edges.map(edge => [edge.key, edge.sessions, edge.tone])).toEqual([['0:a->1:a', 3, 'loss'], ['1:a->2:b', 3, 'gain']])
  expect(studioInsightFlowLayout([pathOf(1, [nodeOf(1, 'a'), nodeOf(2, 'a')])], [transitionOf('a', 'b', 0.9)]).edges.map(edge => edge.tone)).toEqual(['neutral'])
})

test('the same capability at two steps is two nodes', () => {
  const layout = studioInsightFlowLayout([pathOf(2, [nodeOf(1, 'a'), nodeOf(2, 'b'), nodeOf(3, 'a')])], [])

  expect(layout.nodes.map(node => node.key)).toEqual(['0:a', '1:b', '2:a'])
})
