/**
 * The order.
 * @module @lyteboat/ontology-domain-order/objects/order
 */

import { ontologyLink, ontologyObject } from '@lyteboat/ontology'
import { z } from 'zod'
import type { ParcelFields } from './parcel.ts'

const orderFields = z.object({
  id: z.string().describe('订单号'),
  buyer_id: z.string().describe('买家'),
  item: z.string().describe('商品'),
  quantity: z.int().describe('数量'),
  unit_price: z.number().describe('单价'),
  status: z.string().describe('状态'),
})

/** An order as a provider returns one. */
export type OrderFields = z.infer<typeof orderFields>

export const Order = ontologyObject({
  label: '订单',
  aliases: ['单子'],
  description: '网店里的一笔订单。',
  idLabel: '订单号',
  fields: orderFields,
  links: { parcels: ontologyLink<ParcelFields>('Parcel', { many: true }) },
})
