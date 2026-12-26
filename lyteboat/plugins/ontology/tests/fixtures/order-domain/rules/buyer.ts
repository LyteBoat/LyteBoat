/**
 * The rules that judge a buyer.
 * @module @lyteboat/ontology-domain-order/rules/buyer
 */

import { accept, ontologyActor, ontologyRule, reject } from '@lyteboat/ontology'
import { Buyer } from '../objects/buyer.ts'

export const buyer_is_actor = ontologyRule({
  on: Buyer,
  label: '只能看自己的订单列表',
  description: '买家要和登录用户是同一个人。',
  guard: true,
  facts: { buyer: Buyer, actor: ontologyActor },
  decide: ({ buyer, actor }) => (buyer.user_id === actor.userId ? accept() : reject('不能看别人的订单')),
})
