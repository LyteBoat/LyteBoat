import { expect, test } from 'vitest'
import { buildTsCodeGraph, findTsCodeCallees, findTsCodeCoveringTests, tsCodeImpactRadius } from '../src/code-graph/index.ts'
import type { TsCodeGraph } from '../src/code-graph/index.ts'
import { writeTsCodeFiles } from './ts-code-graph-files.ts'

const SHOP_FILES = {
  'shop/src/rules.ts': `
    /** 没有已发货的包裹。 */
    export const no_parcel_shipped = (parcels: unknown[]) => parcels.length === 0
    export const unused_rule = () => true
  `,
  'shop/src/actions.ts': `
    import { no_parcel_shipped } from './rules.ts'
    import { declareAction, declareGateway } from './declaring.ts'
    export class CancelOrder {
      submit() { return 1 }
    }
    export const cancel_order = declareAction({ requires: [no_parcel_shipped] })
    export const OrderGateway = declareGateway(class { cancel() { return 2 } })
    export function cancel(parcels: unknown[]) {
      if (no_parcel_shipped(parcels)) return new CancelOrder().submit()
      return 0
    }
  `,
  'shop/src/declaring.ts': 'export function declareAction(spec: object) { return spec }\nexport function declareGateway(gateway: object) { return gateway }\n',
  'shop/src/api.ts': `
    import { cancel, OrderGateway } from './actions.ts'
    export function handle(parcels: unknown[]) { return cancel(parcels) }
    export function gateway() { return OrderGateway }
  `,
  'shop/tests/cancel.spec.ts': `
    import { expect, test } from 'vitest'
    import { handle } from '../src/api.ts'
    import { CancelOrder } from '../src/actions.ts'
    const handled = () => handle([])
    test('cancels through the handler', () => { expect(handled()).toBe(1) })
    test('submits directly', () => { expect(new CancelOrder().submit()).toBe(1) })
  `,
}

function shopGraph(): TsCodeGraph {
  return buildTsCodeGraph([writeTsCodeFiles(SHOP_FILES)])
}

test('findTsCodeCallees reports calls, instantiations, and references once each, layer by layer', () => {
  const graph = shopGraph()

  const direct = findTsCodeCallees(graph, 'shop.src.actions.cancel')
  const twoLayers = findTsCodeCallees(graph, 'shop.src.api.handle', 2)

  expect(direct.map(neighbor => `${neighbor.edge.kind} ${neighbor.node.nodeId}`)).toEqual([
    'calls shop.src.rules.no_parcel_shipped',
    'calls shop.src.actions.CancelOrder.submit',
    'instantiates shop.src.actions.CancelOrder',
  ])
  expect(twoLayers.map(neighbor => neighbor.node.nodeId)).toEqual([
    'shop.src.actions.cancel', 'shop.src.rules.no_parcel_shipped', 'shop.src.actions.CancelOrder.submit', 'shop.src.actions.CancelOrder',
  ])
  expect(findTsCodeCallees(graph, 'shop.src.actions.cancel_order').map(neighbor => `${neighbor.edge.kind} ${neighbor.node.nodeId}`)).toEqual(['references shop.src.rules.no_parcel_shipped'])
})

test('tsCodeImpactRadius walks dependents up to the depth', () => {
  const graph = shopGraph()

  const oneLayer = tsCodeImpactRadius(graph, 'shop.src.rules.no_parcel_shipped', 1)
  const threeLayers = tsCodeImpactRadius(graph, 'shop.src.rules.no_parcel_shipped', 3)

  expect(oneLayer.nodes.map(node => node.nodeId)).toEqual(['shop.src.rules.no_parcel_shipped', 'shop.src.actions', 'shop.src.actions.cancel_order', 'shop.src.actions.cancel'])
  expect(oneLayer.truncated).toBe(false)
  expect(threeLayers.nodes.map(node => node.nodeId)).toEqual(expect.arrayContaining(['shop.src.api.handle', 'shop.tests.cancel.spec.handled']))
  expect(threeLayers.nodes.map(node => node.nodeId)).not.toContain('shop.src.rules.unused_rule')
})

test('tsCodeImpactRadius counts a class and a declaring variable with their members', () => {
  const graph = shopGraph()

  const classImpact = tsCodeImpactRadius(graph, 'shop.src.actions.CancelOrder', 1)
  const variableImpact = tsCodeImpactRadius(graph, 'shop.src.actions.OrderGateway', 1)

  expect(classImpact.nodes.map(node => node.nodeId)).toEqual([
    'shop.src.actions.CancelOrder', 'shop.src.actions.CancelOrder.submit', 'shop.src.actions.cancel', 'shop.tests.cancel.spec', 'shop.tests.cancel.spec.submits directly',
  ])
  expect(variableImpact.nodes.map(node => node.nodeId)).toEqual([
    'shop.src.actions.OrderGateway', 'shop.src.actions.OrderGateway.cancel', 'shop.src.api', 'shop.src.api.gateway',
  ])
})

test('tsCodeImpactRadius stops at the node limit and says so', () => {
  const impact = tsCodeImpactRadius(shopGraph(), 'shop.src.rules.no_parcel_shipped', 3, 2)

  expect(impact.nodes).toHaveLength(2)
  expect(impact.truncated).toBe(true)
})

test('tsCodeImpactRadius is empty for a node that is not in the graph', () => {
  expect(tsCodeImpactRadius(shopGraph(), 'shop.src.rules.missing')).toEqual({ nodes: [], edges: [], truncated: false })
})

test('findTsCodeCoveringTests finds the tests that use a node directly and through a helper', () => {
  const graph = shopGraph()

  expect(findTsCodeCoveringTests(graph, 'shop.src.rules.no_parcel_shipped', 4).map(node => node.name)).toEqual(['cancels through the handler'])
  expect(findTsCodeCoveringTests(graph, 'shop.src.actions.CancelOrder', 4).map(node => node.name)).toEqual(['submits directly', 'cancels through the handler'])
  expect(findTsCodeCoveringTests(graph, 'shop.src.rules.unused_rule')).toEqual([])
})
