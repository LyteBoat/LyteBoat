import { expect, test } from 'vitest'
import { CancelOrder } from '../src/actions/cancel-order.ts'
import { CancelParcels } from '../src/actions/cancel-parcels.ts'
import { OrderGateway } from '../src/gateways/order-system.ts'
import type { OrderFields } from '../src/objects/order.ts'

const order: OrderFields = { id: 'SO-1', buyer_id: 'U001', item: '帆布袋', quantity: 1, unit_price: 20, status: '待发货' }

test('CancelOrder.submit returns a receipt with the cancellation number', async () => {
  const gateway = new OrderGateway()

  const receipt = await CancelOrder.submit({ reason: '不想要了' }, { order, gateway, key: 'key-1' })

  expect(receipt).toEqual({ ref: 'CANCEL-SO-1', summary: '订单 SO-1 已取消，取消单号 CANCEL-SO-1', changes: ['订单 SO-1 的状态改为已取消'] })
  expect([...gateway.cancelled]).toEqual([['key-1', 'CANCEL-SO-1']])
})

test('CancelOrder.submit cancels once when the same key is submitted twice', async () => {
  const gateway = new OrderGateway()

  const first = await CancelOrder.submit({ reason: '' }, { order, gateway, key: 'key-1' })
  const second = await CancelOrder.submit({ reason: '' }, { order, gateway, key: 'key-1' })

  expect(second.ref).toBe(first.ref)
  expect(gateway.cancelled.size).toBe(1)
})

test('OrderGateway.cancel records another cancellation under a new key', async () => {
  const gateway = new OrderGateway()

  await gateway.cancel('SO-1', '不想要了', 'key-1')
  await gateway.cancel('SO-2', '拍错了', 'key-2')

  expect([...gateway.cancelled]).toEqual([['key-1', 'CANCEL-SO-1'], ['key-2', 'CANCEL-SO-2']])
})

test('CancelParcels.submit cancels every parcel under one cancellation number', async () => {
  const gateway = new OrderGateway()
  const parcels = [
    { id: 'PK-1', order_id: 'SO-1', shipped: false, logistics: '' },
    { id: 'PK-2', order_id: 'SO-1', shipped: false, logistics: '' },
  ]

  const receipt = await CancelParcels.submit({ parcels, reason: '' }, { order, gateway, key: 'key-1' })

  expect(receipt).toEqual({
    ref: 'CANCEL-SO-1-PK-1-PK-2',
    summary: '订单 SO-1 的包裹 PK-1、PK-2 已取消，取消单号 CANCEL-SO-1-PK-1-PK-2',
    changes: ['包裹 PK-1 已取消', '包裹 PK-2 已取消'],
  })
  expect([...gateway.cancelled]).toEqual([['key-1', 'CANCEL-SO-1-PK-1-PK-2']])
})
