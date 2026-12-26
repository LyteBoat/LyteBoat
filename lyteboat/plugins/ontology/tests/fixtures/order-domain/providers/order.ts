/**
 * The order's data provider.
 * @module @lyteboat/ontology-domain-order/providers/order
 */

import { ontologyProvider } from '@lyteboat/ontology'
import { DEMO_ORDER_IDS_WITHOUT_PARCEL_DATA, DEMO_ORDERS, DEMO_PARCELS } from '../demo-order-data.ts'
import { Order } from '../objects/order.ts'
import type { OrderFields } from '../objects/order.ts'
import type { ParcelFields } from '../objects/parcel.ts'

export const DemoOrderSource = ontologyProvider({ serves: Order, label: '订单数据源', description: '从示例数据里取订单和它们的包裹。' }, class {
  /** Orders by order number. */
  async get(ids: readonly string[]): Promise<Record<string, OrderFields>> {
    return Object.fromEntries(DEMO_ORDERS.filter(order => ids.includes(order.id)).map(order => [order.id, order]))
  }

  /** Orders by item name. Other buyers' orders are found too; the order's guard rule removes them. */
  async find(text: string): Promise<OrderFields[]> {
    return DEMO_ORDERS.filter(order => order.item.includes(text))
  }

  /** The parcels of each order; an order whose parcels cannot be fetched is absent from the answer. */
  async link_parcels(subjects: readonly OrderFields[]): Promise<Record<string, ParcelFields[]>> {
    return Object.fromEntries(
      subjects
        .filter(order => !DEMO_ORDER_IDS_WITHOUT_PARCEL_DATA.has(order.id))
        .map(order => [order.id, DEMO_PARCELS.filter(parcel => parcel.order_id === order.id)]),
    )
  }
})
