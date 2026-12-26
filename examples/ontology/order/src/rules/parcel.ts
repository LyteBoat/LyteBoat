/**
 * The rules that judge a parcel.
 * @module @lyteboat/ontology-domain-order/rules/parcel
 */

import { accept, ontologyActor, ontologyRule, reject, unknown } from '@lyteboat/ontology'
import { Parcel } from '../objects/parcel.ts'

export const parcel_order_owned_by_actor = ontologyRule({
  on: Parcel,
  label: '只能看和办自己订单的包裹',
  description: '包裹所在订单的买家要和登录用户对得上。',
  guard: true,
  facts: { order: Parcel.links.order, actor: ontologyActor },
  decide: ({ order, actor }) => {
    // A parcel with no order has no buyer to compare, so whose it is cannot be told.
    if (order === null) return unknown('包裹没有所在的订单', { missing: ['order'] })
    return order.buyer_id === actor.userId ? accept() : reject('不能看别人的包裹')
  },
})

export const parcel_not_shipped = ontologyRule({
  on: Parcel,
  label: '包裹还没发货',
  description: '已经发货的包裹不能取消。',
  facts: { parcel: Parcel },
  decide: ({ parcel }) => (parcel.shipped ? reject('已发货') : accept()),
})
