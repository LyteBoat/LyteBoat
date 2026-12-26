import { expect, test } from 'vitest'
import { ontologyActorOf } from '@lyteboat/ontology'
import { order_total, shipping_fee } from '../src/calculations/order.ts'
import { Buyer, CURRENT_BUYER_ID } from '../src/objects/buyer.ts'
import type { OrderFields } from '../src/objects/order.ts'
import { buyer_is_actor } from '../src/rules/buyer.ts'
import { no_parcel_shipped, order_owned_by_actor, order_still_open, parcels_belong_to_order } from '../src/rules/order.ts'
import { parcel_not_shipped, parcel_order_owned_by_actor } from '../src/rules/parcel.ts'

function orderOf(buyerId: string, status = '待发货'): OrderFields {
  return { id: 'SO-1', buyer_id: buyerId, item: '帆布袋', quantity: 1, unit_price: 20, status }
}

const parcelOf = (id: string, orderId: string, shipped: boolean) => ({ id, order_id: orderId, shipped, logistics: '' })

test('buyer_is_actor accepts the signed-in user and rejects another user', () => {
  const buyer = Buyer.fields.parse({ id: CURRENT_BUYER_ID, user_id: 'U001' })

  expect(buyer_is_actor({ buyer, actor: ontologyActorOf('U001') })).toMatchObject({ outcome: 'accept' })
  expect(buyer_is_actor({ buyer, actor: ontologyActorOf('U002') })).toMatchObject({ outcome: 'reject', reason: '不能看别人的订单' })
})

test('order_owned_by_actor accepts the order\'s buyer and rejects another user', () => {
  expect(order_owned_by_actor({ order: orderOf('U001'), actor: ontologyActorOf('U001') })).toMatchObject({ outcome: 'accept' })
  expect(order_owned_by_actor({ order: orderOf('U001'), actor: ontologyActorOf('U002') })).toMatchObject({ outcome: 'reject', reason: '不能看别人的订单' })
})

test('parcel_order_owned_by_actor accepts the buyer of the parcel\'s order and rejects another user', () => {
  expect(parcel_order_owned_by_actor({ order: orderOf('U001'), actor: ontologyActorOf('U001') })).toMatchObject({ outcome: 'accept' })
  expect(parcel_order_owned_by_actor({ order: orderOf('U001'), actor: ontologyActorOf('U002') })).toMatchObject({ outcome: 'reject', reason: '不能看别人的包裹' })
})

// Deliberate deviation: the reference rule takes the order as a required fact and never sees a parcel without one; here a one-to-one link's value may be `null`, and the rule concludes unknown.
test('parcel_order_owned_by_actor is unknown when the parcel has no order', () => {
  expect(parcel_order_owned_by_actor({ order: null, actor: ontologyActorOf('U001') })).toMatchObject({ outcome: 'unknown', missing: ['order'] })
})

test('parcels_belong_to_order accepts parcels of this order and names a parcel of another order when it rejects', () => {
  const ownParcel = parcelOf('PK-1', 'SO-1', false)

  expect(parcels_belong_to_order({ order: orderOf('U001'), params: { parcels: [ownParcel] } })).toMatchObject({ outcome: 'accept' })
  expect(parcels_belong_to_order({ order: orderOf('U001'), params: { parcels: [ownParcel, parcelOf('PK-2', 'SO-2', false)] } }))
    .toMatchObject({ outcome: 'reject', reason: '包裹 PK-2 不是这笔订单的' })
})

test('no_parcel_shipped accepts with a refund notice when nothing has shipped', () => {
  expect(no_parcel_shipped({ parcels: [parcelOf('PK-1', 'SO-1', false)] })).toMatchObject({ outcome: 'accept', notice: '取消以后货款原路退回，一般三个工作日到账' })
})

test('no_parcel_shipped names the shipped parcel when it rejects', () => {
  expect(no_parcel_shipped({ parcels: [parcelOf('PK-1', 'SO-1', false), parcelOf('PK-2', 'SO-1', true)] })).toMatchObject({ outcome: 'reject', reason: '包裹 PK-2 已发货' })
})

test('parcel_not_shipped accepts a parcel still in the warehouse and rejects a shipped one', () => {
  expect(parcel_not_shipped({ parcel: parcelOf('PK-1', 'SO-1', false) })).toMatchObject({ outcome: 'accept' })
  expect(parcel_not_shipped({ parcel: parcelOf('PK-1', 'SO-1', true) })).toMatchObject({ outcome: 'reject', reason: '已发货' })
})

test('order_still_open accepts an order waiting to ship and rejects a received one', () => {
  expect(order_still_open({ order: orderOf('U001') })).toMatchObject({ outcome: 'accept' })
  expect(order_still_open({ order: orderOf('U001', '已签收') })).toMatchObject({ outcome: 'reject', reason: '订单已签收' })
})

test('order_total multiplies quantity by unit price, and shipping_fee is free from the floor up', () => {
  expect(order_total({ order: { ...orderOf('U001'), quantity: 2, unit_price: 39 } })).toBe(78)
  expect(shipping_fee({ order_total: 78, free_shipping_floor: 99 })).toBe(8)
  expect(shipping_fee({ order_total: 99, free_shipping_floor: 99 })).toBe(0)
})
