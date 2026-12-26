/**
 * The calculations on an order.
 * @module @lyteboat/ontology-domain-order/calculations/order
 */

import { ontologyCalculation } from '@lyteboat/ontology'
import { FREE_SHIPPING_FLOOR } from '../business-dictionary/shipping.ts'
import { Order } from '../objects/order.ts'

export const order_total = ontologyCalculation({
  on: Order,
  label: '订单金额',
  description: '订单金额等于数量乘单价。',
  facts: { order: Order },
  compute: ({ order }): number => order.quantity * order.unit_price,
})

export const shipping_fee = ontologyCalculation({
  on: Order,
  label: '运费',
  description: '订单金额达到包邮门槛免运费，否则收 8 元。',
  facts: { order_total, free_shipping_floor: FREE_SHIPPING_FLOOR },
  compute: ({ order_total: orderTotal, free_shipping_floor: freeShippingFloor }): number => (orderTotal >= freeShippingFloor ? 0 : 8),
})
