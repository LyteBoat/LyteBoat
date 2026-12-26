/**
 * The buyer's data provider.
 * @module @lyteboat/ontology-domain-order/providers/buyer
 */

import { ontologyProvider } from '@lyteboat/ontology'
import type { OntologyActor } from '@lyteboat/ontology'
import { DEMO_ORDERS } from '../demo-order-data.ts'
import { Buyer, CURRENT_BUYER_ID } from '../objects/buyer.ts'
import type { BuyerFields } from '../objects/buyer.ts'
import type { OrderFields } from '../objects/order.ts'

export const DemoBuyerSource = ontologyProvider({ serves: Buyer, label: '买家数据源', description: '按当前登录用户取买家本人，和他的全部订单。', actorMethods: ['get'] }, class {
  /** Only the number that means "the user in the conversation" exists; every other number has no buyer. */
  async get(ids: readonly string[], actor: OntologyActor): Promise<Record<string, BuyerFields>> {
    return Object.fromEntries(ids.filter(buyerId => buyerId === CURRENT_BUYER_ID).map(buyerId => [buyerId, { id: buyerId, user_id: actor.userId }]))
  }

  /** Every order of each buyer; an empty list when the buyer has none. */
  async link_orders(subjects: readonly BuyerFields[]): Promise<Record<string, OrderFields[]>> {
    return Object.fromEntries(subjects.map(buyer => [buyer.id, DEMO_ORDERS.filter(order => order.buyer_id === buyer.user_id)]))
  }
})
