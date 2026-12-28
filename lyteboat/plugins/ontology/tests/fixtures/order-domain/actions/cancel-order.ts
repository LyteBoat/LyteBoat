/**
 * Cancelling an order.
 * @module @lyteboat/ontology-domain-order/actions/cancel-order
 */

import { ontologyAction, ontologyIdempotencyKey } from '@lyteboat/ontology'
import { z } from 'zod'
import { OrderGateway } from '../gateways/order-system.ts'
import { Order } from '../objects/order.ts'
import { no_parcel_shipped } from '../rules/order.ts'

export const CancelOrder = ontologyAction({
  on: Order,
  label: '取消订单',
  aliases: ['撤单', '退单'],
  description: '取消一笔还没有包裹发货的订单。',
  requires: [no_parcel_shipped],
  confirm: true,
  fields: z.strictObject({ reason: z.string().default('').describe('取消原因') }),
  facts: { order: Order, gateway: OrderGateway, key: ontologyIdempotencyKey },
  submit: async ({ reason }, { order, gateway, key }) => {
    const cancelRef = await gateway.cancel(order.id, reason, key)
    return { ref: cancelRef, summary: `订单 ${order.id} 已取消，取消单号 ${cancelRef}`, changes: [`订单 ${order.id} 的状态改为已取消`] }
  },
})
