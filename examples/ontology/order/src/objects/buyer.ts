/**
 * The buyer.
 * @module @lyteboat/ontology-domain-order/objects/buyer
 */

import { ontologyLink, ontologyObject } from '@lyteboat/ontology'
import { z } from 'zod'
import type { OrderFields } from './order.ts'

/** The one buyer number there is: the user in the conversation. */
export const CURRENT_BUYER_ID = 'me'

const buyerFields = z.object({
  id: z.string().describe('编号'),
  user_id: z.string().describe('登录用户'),
})

/** A buyer as a provider returns one. */
export type BuyerFields = z.infer<typeof buyerFields>

export const Buyer = ontologyObject({
  label: '买家',
  aliases: ['我'],
  description: '正在对话的买家，他的全部订单从这里列。',
  idLabel: `「${CURRENT_BUYER_ID}」，就是正在对话的用户，不问用户要编号`,
  fields: buyerFields,
  links: { orders: ontologyLink<OrderFields>('Order', { many: true }) },
})
