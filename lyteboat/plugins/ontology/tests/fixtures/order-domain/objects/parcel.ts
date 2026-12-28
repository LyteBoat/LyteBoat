/**
 * The parcel.
 * @module @lyteboat/ontology-domain-order/objects/parcel
 */

import { ontologyLink, ontologyObject } from '@lyteboat/ontology'
import { z } from 'zod'
import type { OrderFields } from './order.ts'

const parcelFields = z.object({
  id: z.string().describe('包裹号'),
  order_id: z.string().describe('所属订单'),
  shipped: z.boolean().describe('发货了没有'),
  logistics: z.string().default('').describe('物流进度'),
})

/** A parcel as a provider returns one. */
export type ParcelFields = z.infer<typeof parcelFields>

export const Parcel = ontologyObject({
  label: '包裹',
  aliases: ['快递'],
  description: '订单拆出来的一个包裹。',
  idLabel: '包裹号',
  fields: parcelFields,
  // A parcel has no buyer of its own: its guard rule reaches the order through this link and compares the order's buyer.
  links: { order: ontologyLink<OrderFields>('Order') },
})
