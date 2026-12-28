/**
 * Cancelling parcels.
 * @module @lyteboat/ontology-domain-order/actions/cancel-parcels
 */

import { ontologyAction, ontologyIdempotencyKey, ontologyRef } from '@lyteboat/ontology'
import { z } from 'zod'
import { OrderGateway } from '../gateways/order-system.ts'
import { Order } from '../objects/order.ts'
import { Parcel } from '../objects/parcel.ts'
import { parcels_belong_to_order } from '../rules/order.ts'
import { parcel_not_shipped } from '../rules/parcel.ts'

export const CancelParcels = ontologyAction({
  on: Order,
  label: '取消包裹',
  aliases: ['退掉包裹'],
  description: '取消订单里还没发货的几个包裹，要取消的一次填全；有一个已发货就一个都不取消。',
  requires: [parcels_belong_to_order, parcel_not_shipped],
  confirm: true,
  fields: z.strictObject({
    parcels: z.array(ontologyRef(Parcel)).min(1).describe('要取消的包裹'),
    reason: z.string().default('').describe('取消原因'),
  }),
  facts: { order: Order, gateway: OrderGateway, key: ontologyIdempotencyKey },
  submit: async ({ parcels, reason }, { order, gateway, key }) => {
    const parcelIds = parcels.map(parcel => parcel.id)
    const cancelRef = await gateway.cancelParcels(order.id, parcelIds, reason, key)
    return {
      ref: cancelRef,
      summary: `订单 ${order.id} 的包裹 ${parcelIds.join('、')} 已取消，取消单号 ${cancelRef}`,
      changes: parcelIds.map(parcelId => `包裹 ${parcelId} 已取消`),
    }
  },
})
