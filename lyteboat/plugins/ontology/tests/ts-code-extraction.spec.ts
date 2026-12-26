import path from 'node:path'
import { expect, test } from 'vitest'
import { buildTsCodeGraph, tsModuleNameOf } from '../src/code-graph/index.ts'
import { tsCodeEdgesOfKind, writeTsCodeFiles } from './ts-code-graph-files.ts'

test('tsModuleNameOf names a file by its path under the root, without extension', () => {
  expect(tsModuleNameOf('/onto/order/src/rules/order.ts', '/onto')).toBe('order.src.rules.order')
  expect(tsModuleNameOf('/onto/order/src/index.mts', '/onto')).toBe('order.src.index')
})

test('buildTsCodeGraph records a function node with its lines, JSDoc, signature, and async flag', () => {
  const root = writeTsCodeFiles({
    'shop/pricing.ts': [
      '/**',
      ' * Pricing of an order.',
      ' * @module shop/pricing',
      ' */',
      '',
      '/**',
      ' * The total of an order.',
      ' * Second line.',
      ' */',
      'export async function orderTotal(quantity: number, unitPrice = 1): Promise<number> {',
      '  return quantity * unitPrice',
      '}',
      '',
    ].join('\n'),
  })

  const graph = buildTsCodeGraph([root])

  expect(graph.node('shop.pricing')).toMatchObject({ kind: 'module', name: 'pricing', docstring: 'Pricing of an order.', startLine: 1, endLine: 13 })
  expect(graph.node('shop.pricing.orderTotal')).toEqual({
    nodeId: 'shop.pricing.orderTotal',
    kind: 'function',
    name: 'orderTotal',
    qualifiedName: 'shop.pricing.orderTotal',
    filePath: `${root.split(path.sep).join('/')}/shop/pricing.ts`,
    startLine: 10,
    endLine: 12,
    docstring: 'The total of an order.',
    signature: '(quantity: number, unitPrice = 1): Promise<number>',
    isAsync: true,
    isTest: false,
    assignedCallName: '',
    importTarget: '',
  })
  expect(tsCodeEdgesOfKind(graph, 'contains')).toEqual(['shop.pricing -> shop.pricing.orderTotal'])
  expect(graph.diagnostics).toEqual([])
})

test('buildTsCodeGraph records class members, arrow-function variables, and nested functions', () => {
  const root = writeTsCodeFiles({
    'shop.ts': `
      export class Cart extends Object {
        static limit = 3
        items: string[] = []
        constructor(readonly owner: string) { super() }
        add(item: string): void {
          function normalize(text: string) { return text.trim() }
          this.items.push(normalize(item))
        }
        clear = () => { this.items = [] }
      }
      export const emptyCart = (owner: string) => new Cart(owner)
      export enum Channel { App = 'app', Store = 'store' }
      export interface Priced { price: number }
      export type Price = Priced['price']
    `,
  })

  const graph = buildTsCodeGraph([root])

  const kinds = Object.fromEntries(graph.nodes.map(node => [node.nodeId, node.kind]))
  expect(kinds).toEqual({
    'shop': 'module',
    'shop.Cart': 'class',
    'shop.Cart.limit': 'variable',
    'shop.Cart.items': 'variable',
    'shop.Cart.constructor': 'method',
    'shop.Cart.add': 'method',
    'shop.Cart.add.normalize': 'function',
    'shop.Cart.clear': 'method',
    'shop.emptyCart': 'function',
    'shop.Channel': 'class',
    'shop.Channel.App': 'variable',
    'shop.Channel.Store': 'variable',
    'shop.Priced': 'class',
    'shop.Price': 'variable',
  })
  expect(graph.node('shop.Cart')?.signature).toBe('extends Object')
  expect(tsCodeEdgesOfKind(graph, 'contains')).toContain('shop.Cart.add -> shop.Cart.add.normalize')
  expect(tsCodeEdgesOfKind(graph, 'calls')).toContain('shop.Cart.add -> shop.Cart.add.normalize')
  expect(tsCodeEdgesOfKind(graph, 'instantiates')).toEqual(['shop.emptyCart -> shop.Cart'])
})

test('buildTsCodeGraph makes a declaring call\'s variable own what its initializer reaches', () => {
  const root = writeTsCodeFiles({
    'order/rules.ts': `
      import { ontologyRule, accept } from '@lyteboat/ontology'
      import { Order } from './objects.ts'
      import { shippedIds } from './parcels.ts'

      /** 订单只要有一个包裹已经发货，就不能直接取消。 */
      export const no_parcel_shipped = ontologyRule({
        on: Order,
        facts: { parcels: Order.links.parcels },
        decide({ parcels }) {
          return shippedIds(parcels).length > 0 ? reject('已发货') : accept()
        },
      }) satisfies unknown
    `,
    'order/objects.ts': `
      import { ontologyObject } from '@lyteboat/ontology'
      export const Order = ontologyObject({ label: '订单' })
    `,
    'order/parcels.ts': `
      export const shippedIds = (parcels: { id: string, shipped: boolean }[]) => parcels.filter(parcel => parcel.shipped).map(parcel => parcel.id)
    `,
  })

  const graph = buildTsCodeGraph([root])

  const rule = graph.node('order.rules.no_parcel_shipped')
  expect(rule).toMatchObject({ kind: 'variable', assignedCallName: 'ontologyRule', docstring: '订单只要有一个包裹已经发货，就不能直接取消。', startLine: 7, endLine: 13 })
  expect(graph.outgoingEdges('order.rules.no_parcel_shipped').map(edge => `${edge.kind} ${edge.targetId}`)).toEqual([
    'references order.objects.Order',
    'references order.objects.Order',
    'calls order.parcels.shippedIds',
  ])
  expect(graph.unresolvedReferences.filter(reference => reference.sourceId === 'order.rules.no_parcel_shipped')).toEqual([
    { sourceId: 'order.rules.no_parcel_shipped', name: 'ontologyRule', kind: 'declares', line: 7, isExternal: true, importTarget: '@lyteboat/ontology#ontologyRule' },
    { sourceId: 'order.rules.no_parcel_shipped', name: 'reject', kind: 'calls', line: 11, isExternal: false, importTarget: '' },
    { sourceId: 'order.rules.no_parcel_shipped', name: 'accept', kind: 'calls', line: 11, isExternal: true, importTarget: '@lyteboat/ontology#accept' },
  ])
})

test('buildTsCodeGraph gives a class expression\'s methods to the variable its declaring call is assigned to', () => {
  const root = writeTsCodeFiles({
    'order/gateway.ts': `
      import { ontologyGateway } from '@lyteboat/ontology'
      import { post } from './http.ts'
      export const OrderGateway = ontologyGateway({ label: '订单系统' }, class {
        async cancel(orderId: string) { return this.send('cancel', orderId) }
        private send(verb: string, orderId: string) { return post(verb, orderId) }
      })
    `,
    'order/http.ts': 'export function post(verb: string, id: string) { return `${verb}:${id}` }\n',
  })

  const graph = buildTsCodeGraph([root])

  expect(graph.node('order.gateway.OrderGateway')?.kind).toBe('variable')
  expect(graph.node('order.gateway.OrderGateway.cancel')).toMatchObject({ kind: 'method', isAsync: true })
  expect(tsCodeEdgesOfKind(graph, 'contains')).toEqual(expect.arrayContaining([
    'order.gateway.OrderGateway -> order.gateway.OrderGateway.cancel',
    'order.gateway.OrderGateway -> order.gateway.OrderGateway.send',
  ]))
  expect(tsCodeEdgesOfKind(graph, 'calls')).toEqual([
    'order.gateway.OrderGateway.cancel -> order.gateway.OrderGateway.send',
    'order.gateway.OrderGateway.send -> order.http.post',
  ])
})

test('buildTsCodeGraph makes no variable node for a destructuring declaration', () => {
  const root = writeTsCodeFiles({ 'pair.ts': 'export const [first, second] = [1, 2]\nexport const { third } = { third: 3 }\n' })

  const graph = buildTsCodeGraph([root])

  expect(graph.nodes.map(node => node.nodeId)).toEqual(['pair'])
})

test('buildTsCodeGraph records an import node per imported name', () => {
  const root = writeTsCodeFiles({
    'main.ts': `
      import fs, { readFile as read } from 'node:fs'
      import * as rules from './rules.ts'
      import './setup.ts'
    `,
    'rules.ts': 'export const one = 1\n',
    'setup.ts': '',
  })

  const graph = buildTsCodeGraph([root])

  const imports = graph.nodes.filter(node => node.kind === 'import').map(node => [node.nodeId, node.qualifiedName, node.importTarget])
  expect(imports).toEqual([
    ['main#import:fs', 'main.fs', 'node:fs#default'],
    ['main#import:read', 'main.read', 'node:fs#readFile'],
    ['main#import:rules', 'main.rules', './rules.ts#*'],
  ])
  expect(graph.node('main#import:read')?.signature).toBe('import fs, { readFile as read } from \'node:fs\'')
  expect(tsCodeEdgesOfKind(graph, 'imports')).toEqual(['main -> rules', 'main -> setup'])
})

test('buildTsCodeGraph turns a file with a syntax error into a diagnostic and keeps the others', () => {
  const root = writeTsCodeFiles({ 'broken.ts': 'export const total = (1 +\n', 'fine.ts': 'export const one = 1\n' })

  const graph = buildTsCodeGraph([root])

  expect(graph.nodes.map(node => node.nodeId)).toEqual(['fine', 'fine.one'])
  expect(graph.diagnostics).toEqual([{ filePath: `${root.split(path.sep).join('/')}/broken.ts`, line: 1, message: 'Expression expected.' }])
})

test('buildTsCodeGraph turns a file that is not UTF-8 into a diagnostic', () => {
  const root = writeTsCodeFiles({ 'latin.ts': new Uint8Array([0x63, 0x6f, 0x6e, 0x73, 0x74, 0x20, 0xff, 0xfe]) })

  const graph = buildTsCodeGraph([root])

  expect(graph.nodes).toEqual([])
  expect(graph.diagnostics).toHaveLength(1)
  expect(graph.diagnostics[0]?.line).toBe(0)
})

test('buildTsCodeGraph turns a file nested too deep to walk into a diagnostic', () => {
  const root = writeTsCodeFiles({ 'deep.ts': `export const sum = ${'('.repeat(20_000)}1${')'.repeat(20_000)}\n` })

  const graph = buildTsCodeGraph([root])

  expect(graph.diagnostics.map(diagnostic => diagnostic.message)).toEqual(['表达式嵌套太深'])
})

test('buildTsCodeGraph keeps the last node of a redeclared name and every body\'s references', () => {
  const root = writeTsCodeFiles({
    'overloads.ts': `
      function early() { return 1 }
      function late() { return 2 }
      export function pick(kind: 'a'): number
      export function pick(kind: string): number {
        return kind === 'a' ? early() : late()
      }
    `,
  })

  const graph = buildTsCodeGraph([root])

  expect(graph.node('overloads.pick')).toMatchObject({ startLine: 5, signature: '(kind: string): number' })
  expect(tsCodeEdgesOfKind(graph, 'calls')).toEqual(['overloads.pick -> overloads.early', 'overloads.pick -> overloads.late'])
})

test('buildTsCodeGraph makes a test node of each test and it callback, named by its titles', () => {
  const root = writeTsCodeFiles({
    'order/tests/rules.spec.ts': `
      import { describe, expect, it, test } from 'vitest'
      import { rule } from '../src/rules.ts'
      const decide = () => rule()
      test('rule accepts', async () => { expect(decide()).toBe(true) })
      describe('order rules', () => {
        it.each([1, 2])('rule rejects %d', () => { rule() })
      })
    `,
    'order/src/rules.ts': 'export function rule() { return true }\n',
  })

  const graph = buildTsCodeGraph([root])

  const tests = graph.nodes.filter(node => node.isTest)
  expect(tests.map(node => [node.nodeId, node.name, node.kind, node.isAsync])).toEqual([
    ['order.tests.rules.spec.rule accepts', 'rule accepts', 'function', true],
    ['order.tests.rules.spec.order rules > rule rejects %d', 'order rules > rule rejects %d', 'function', false],
  ])
  expect(graph.node('order.tests.rules.spec.decide')?.isTest).toBe(false)
  expect(tsCodeEdgesOfKind(graph, 'calls')).toEqual(expect.arrayContaining([
    'order.tests.rules.spec.rule accepts -> order.tests.rules.spec.decide',
    'order.tests.rules.spec.order rules > rule rejects %d -> order.src.rules.rule',
    'order.tests.rules.spec.decide -> order.src.rules.rule',
  ]))
})

test('buildTsCodeGraph gives the same graph for the same input', () => {
  const root = writeTsCodeFiles({
    'b.ts': 'import { a } from \'./a.ts\'\nexport const b = a()\n',
    'a.ts': 'export function a() { return 1 }\n',
  })

  const first = buildTsCodeGraph([root])
  const second = buildTsCodeGraph([root])

  expect(first.nodes.map(node => node.nodeId)).toEqual(['a', 'a.a', 'b', 'b#import:a', 'b.b'])
  expect(second.nodes).toEqual(first.nodes)
  expect(second.edges).toEqual(first.edges)
  expect(second.unresolvedReferences).toEqual(first.unresolvedReferences)
})

test('buildTsCodeGraph skips declaration files, dot directories, installed packages, and build output', () => {
  const root = writeTsCodeFiles({
    'src/kept.ts': '',
    'src/kept.mjs': '',
    'src/types.d.ts': '',
    'src/notes.md': '',
    '.cache/hidden.ts': '',
    'node_modules/pkg/index.js': '',
    'lib/kept.js': '',
  })

  const graph = buildTsCodeGraph([root])

  expect(graph.nodes.map(node => node.nodeId)).toEqual(['src.kept'])
  expect(graph.diagnostics).toEqual([{ filePath: `${root.split(path.sep).join('/')}/src/kept.ts`, line: 0, message: `模块名 src.kept 和 ${root.split(path.sep).join('/')}/src/kept.mjs 重复，这个文件没有收进图` }])
})

test('buildTsCodeGraph throws when a root is not a directory', () => {
  const root = writeTsCodeFiles({ 'a.ts': '' })

  expect(() => buildTsCodeGraph([path.join(root, 'missing')])).toThrow('scan root is not a directory')
})
