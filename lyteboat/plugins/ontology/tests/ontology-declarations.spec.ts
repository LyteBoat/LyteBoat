import { expect, test } from 'vitest'
import { z } from 'zod'
import {
  accept,
  bindOntologyFacts,
  isOntologyDecision,
  ontologyAction,
  ontologyActor,
  ontologyBusinessDictionary,
  ontologyCalculation,
  ontologyDeclarationOf,
  ontologyGateway,
  ontologyIdempotencyKey,
  ontologyLink,
  ontologyObject,
  ontologyOptional,
  ontologyParams,
  ontologyProvider,
  ontologyRef,
  ontologyReferencedObjectType,
  OntologyRegistry,
  ontologyRule,
  reject,
  unknown,
} from '@lyteboat/ontology'
import type { OntologyObjectType } from '@lyteboat/ontology'

const orderFields = z.object({ id: z.string(), buyer_id: z.string(), quantity: z.int(), unit_price: z.number() })
type OrderFields = z.infer<typeof orderFields>
const parcelFields = z.object({ id: z.string(), order_id: z.string(), shipped: z.boolean() })
type ParcelFields = z.infer<typeof parcelFields>

const Order = ontologyObject({
  label: '订单',
  aliases: ['单子'],
  description: '网店里的一笔订单。',
  idLabel: '订单号',
  fields: orderFields,
  links: { parcels: ontologyLink<ParcelFields>(() => Parcel, { many: true }) },
})
const Parcel: OntologyObjectType<ParcelFields, { order: ReturnType<typeof ontologyLink<OrderFields>> }> = ontologyObject({
  label: '包裹',
  description: '订单拆出来的一个包裹。',
  fields: parcelFields,
  links: { order: ontologyLink<OrderFields>('Order') },
})
const FREE_SHIPPING_FLOOR = ontologyBusinessDictionary(99, { label: '包邮门槛', unit: '元' })

const order_total = ontologyCalculation({
  on: Order,
  label: '订单金额',
  description: '订单金额等于数量乘单价。',
  facts: { order: Order },
  compute: ({ order }) => order.quantity * order.unit_price,
})
const shipping_fee = ontologyCalculation({
  on: Order,
  label: '运费',
  description: '订单金额达到包邮门槛免运费，否则收 8 元。',
  facts: { order_total, free_shipping_floor: FREE_SHIPPING_FLOOR },
  compute: ({ order_total: total, free_shipping_floor: floor }) => (typeof total === 'number' && total >= floor ? 0 : 8),
})
const order_owned_by_actor = ontologyRule({
  on: Order,
  label: '只能看和办自己的订单',
  description: '订单的买家要和登录用户对得上。',
  guard: true,
  facts: { order: Order, actor: ontologyActor },
  decide: ({ order, actor }) => (order.buyer_id === actor.userId ? accept() : reject('不能看别人的订单')),
})
const no_parcel_shipped = ontologyRule({
  on: Order,
  label: '没有已发货的包裹',
  description: '订单只要有一个包裹已经发货，就不能直接取消。',
  facts: { parcels: Order.links.parcels, channel: ontologyOptional(ontologyParams(z.object({ channel: z.enum(['app', 'store']) }))) },
  decide: ({ parcels }) => {
    const shipped = parcels.filter(parcel => parcel.shipped).map(parcel => parcel.id)
    return shipped.length > 0 ? reject(`包裹 ${shipped.join('、')} 已发货`) : accept('', { notice: '货款原路退回' })
  },
})
const OrderGateway = ontologyGateway({ label: '订单系统', description: '网店订单系统的写入口。' }, class {
  readonly cancelled = new Map<string, string>()
  async cancel(orderId: string, idempotencyKey: string): Promise<string> {
    const cancelRef = this.cancelled.get(idempotencyKey) ?? `CANCEL-${orderId}`
    this.cancelled.set(idempotencyKey, cancelRef)
    return cancelRef
  }
})
const CancelParcels = ontologyAction({
  on: Order,
  label: '取消包裹',
  description: '取消订单里还没发货的几个包裹。',
  requires: [no_parcel_shipped],
  confirm: true,
  fields: z.strictObject({ parcels: z.array(ontologyRef(Parcel)).min(1).describe('要取消的包裹'), reason: z.string().default('').describe('取消原因') }),
  facts: { order: Order, gateway: OrderGateway, key: ontologyIdempotencyKey },
  submit: async (fields, { order, gateway, key }) => {
    const cancelRef = await gateway.cancel(order.id, key)
    return { ref: cancelRef, summary: `订单 ${order.id} 的包裹 ${fields.parcels.map(parcel => parcel.id).join('、')} 已取消` }
  },
})
const DemoOrderSource = ontologyProvider({ serves: Order, label: '订单数据源', description: '从示例数据里取订单。', actorMethods: ['get'] }, class {
  async get(ids: readonly string[]): Promise<Record<string, OrderFields>> {
    return Object.fromEntries(ids.map(id => [id, { id, buyer_id: 'u1', quantity: 2, unit_price: 30 }]))
  }

  async link_parcels(subjects: readonly OrderFields[]): Promise<Record<string, ParcelFields[]>> {
    return Object.fromEntries(subjects.map(order => [order.id, []]))
  }
})

function orderRegistry(): OntologyRegistry {
  const registry = new OntologyRegistry()
  registry.registerModule('order', 'order.objects', { Order, Parcel, FREE_SHIPPING_FLOOR, notDeclared: 1 })
  registry.registerModule('order', 'order.rules', { order_total, shipping_fee, order_owned_by_actor, no_parcel_shipped })
  registry.registerModule('order', 'order.actions', { CancelParcels, OrderGateway, DemoOrderSource })
  return registry
}

test('a rule and a calculation are called with their facts, as a test of a domain calls them', () => {
  expect(order_total({ order: { id: 'SO-1', buyer_id: 'u1', quantity: 2, unit_price: 30 } })).toBe(60)
  expect(no_parcel_shipped({ parcels: [{ id: 'PK-1', order_id: 'SO-1', shipped: true }], channel: undefined })).toMatchObject({ outcome: 'reject', reason: '包裹 PK-1 已发货' })
  expect(no_parcel_shipped({ parcels: [], channel: undefined })).toMatchObject({ outcome: 'accept', notice: '货款原路退回' })
  expect(isOntologyDecision(unknown('没取到', { missing: ['parcels'] }))).toBe(true)
  expect(isOntologyDecision({ outcome: 'accept', reason: '', missing: [], notice: '' })).toBe(false)
})

test('the registry names an asset after its export and keeps the first of two declarations that claim one id', () => {
  const registry = orderRegistry()
  expect(registry.assets().map(asset => `${asset.kind} ${asset.assetId}`)).toEqual([
    'object order.Order', 'object order.Parcel', 'business_dictionary order.FREE_SHIPPING_FLOOR',
    'calculation order.order_total', 'calculation order.shipping_fee', 'rule order.order_owned_by_actor', 'rule order.no_parcel_shipped',
    'action order.CancelParcels', 'gateway order.OrderGateway', 'provider order.DemoOrderSource',
  ])
  expect(registry.assetOf(Order)?.label).toBe('订单')
  expect(registry.guardRulesOn(registry.objectTypeOf(Order) ?? registry.assets()[1]!).map(asset => asset.name)).toEqual(['order_owned_by_actor'])
  expect(registry.linkTarget(registry.assets()[0]!, 'parcels')?.assetId).toBe('order.Parcel')
  expect(registry.linkTarget(registry.assets()[1]!, 'order')?.assetId).toBe('order.Order')

  registry.registerModule('order', 'order.again', { Order: ontologyObject({ label: '另一个订单', description: '', fields: orderFields }) })
  expect(registry.duplicates).toEqual([{ assetId: 'order.Order', firstModule: 'order.objects', secondModule: 'order.again' }])
})

test('a fact resolves to what it points at, and is named after it rather than after its key', () => {
  const registry = orderRegistry()
  const factsOf = (declared: object) => bindOntologyFacts(registry, registry.assetOf(declared)!).map(source => `${source.key}=${source.kind}:${source.name}:${source.refId}${source.optional ? '?' : ''}`)
  expect(factsOf(shipping_fee)).toEqual(['order_total=calculation:order_total:order.order_total', 'free_shipping_floor=business_dictionary:free_shipping_floor:order.FREE_SHIPPING_FLOOR'])
  expect(factsOf(order_owned_by_actor)).toEqual(['order=subject:order:order.Order', 'actor=actor:actor:'])
  expect(factsOf(no_parcel_shipped)).toEqual(['parcels=link:parcels:order.Order.parcels', 'channel=caller_params:params:?'])
  expect(factsOf(CancelParcels)).toEqual(['order=subject:order:order.Order', 'gateway=gateway:gateway:order.OrderGateway', 'key=idempotency_key:key:'])
})

test('a fact a function may not read is unresolved: a link of another object, the params in a submit function', () => {
  const registry = orderRegistry()
  const parcel_rule = ontologyRule({ on: Parcel, label: '包裹规则', description: '', facts: { parcels: Order.links.parcels, key: ontologyIdempotencyKey }, decide: () => accept() })
  registry.registerModule('order', 'order.more', { parcel_rule })
  expect(bindOntologyFacts(registry, registry.assetOf(parcel_rule)!).map(source => source.kind)).toEqual(['unresolved', 'unresolved'])
  expect(() => bindOntologyFacts(registry, registry.assetOf(Order)!)).toThrow('order.Order 不是规则、计算或动作')
})

test('a declaration refuses an async rule and an object type that is both public and internal', () => {
  // The cast stands for a JavaScript domain, whose rule nothing type-checks.
  const asyncDecide = (async () => accept()) as unknown as () => ReturnType<typeof accept>
  expect(() => ontologyRule({ on: Order, label: '异步规则', description: '', facts: {}, decide: asyncDecide })).toThrow('异步规则 不能写成 async 函数')
  expect(() => ontologyObject({ label: '库位', description: '', fields: z.object({ id: z.string() }), public: true, internal: true })).toThrow('不能同时写 public 和 internal')
})

test('a reference field remembers its object type, and a provider declares which fetchers take the actor', () => {
  expect(ontologyReferencedObjectType(ontologyRef(Parcel))).toBe(Parcel)
  expect(ontologyReferencedObjectType(ontologyRef(Parcel).describe('要取消的包裹'))).toBe(Parcel)
  expect(ontologyReferencedObjectType(z.string())).toBeUndefined()
  const provider = ontologyDeclarationOf(DemoOrderSource)
  expect(provider?.kind === 'provider' ? [...provider.methodsTakingActor] : []).toEqual(['get'])
  expect(ontologyDeclarationOf('Order')).toBeUndefined()
})
