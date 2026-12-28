/**
 * The rules that judge an order.
 * @module @lyteboat/ontology-domain-order/rules/order
 */

import { accept, ontologyActor, ontologyParams, ontologyRef, ontologyRule, reject } from '@lyteboat/ontology'
import { z } from 'zod'
import { Order } from '../objects/order.ts'
import { Parcel } from '../objects/parcel.ts'

export const order_owned_by_actor = ontologyRule({
  on: Order,
  label: '只能看和办自己的订单',
  description: '订单的买家要和登录用户对得上。',
  guard: true,
  facts: { order: Order, actor: ontologyActor },
  decide: ({ order, actor }) => (order.buyer_id === actor.userId ? accept() : reject('不能看别人的订单')),
})

/** The parcels the "cancel parcels" action is filled in with. */
const parcelsToCancel = z.object({ parcels: z.array(ontologyRef(Parcel)).describe('要取消的包裹') })

// It only gates "cancel parcels" and tells the model nothing when queried alone, so it is internal and the catalog leaves it out.
export const parcels_belong_to_order = ontologyRule({
  on: Order,
  label: '包裹都是这笔订单的',
  description: '要取消的包裹得是这笔订单拆出来的，不能拿另一笔订单的包裹来取消。',
  internal: true,
  facts: { order: Order, params: ontologyParams(parcelsToCancel) },
  decide: ({ order, params }) => {
    const others = params.parcels.filter(parcel => parcel.order_id !== order.id).map(parcel => parcel.id)
    return others.length > 0 ? reject(`包裹 ${others.join('、')} 不是这笔订单的`) : accept()
  },
})

export const order_still_open = ontologyRule({
  on: Order,
  label: '订单还没结束',
  description: '已经签收或者已经取消的订单不能再取消。',
  facts: { order: Order },
  decide: ({ order }) => (order.status === '已签收' || order.status === '已取消' ? reject(`订单${order.status}`) : accept()),
})

export const no_parcel_shipped = ontologyRule({
  on: Order,
  label: '没有已发货的包裹',
  description: '订单只要有一个包裹已经发货，就不能直接取消。',
  requires: [order_still_open],
  facts: { parcels: Order.links.parcels },
  decide: ({ parcels }) => {
    const shipped = parcels.filter(parcel => parcel.shipped).map(parcel => parcel.id)
    return shipped.length > 0 ? reject(`包裹 ${shipped.join('、')} 已发货`) : accept('', { notice: '取消以后货款原路退回，一般三个工作日到账' })
  },
})
