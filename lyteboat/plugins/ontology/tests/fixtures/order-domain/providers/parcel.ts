/**
 * The parcel's data provider.
 * @module @lyteboat/ontology-domain-order/providers/parcel
 */

import { ontologyProvider } from '@lyteboat/ontology'
import { DEMO_ORDERS, DEMO_PARCELS } from '../demo-order-data.ts'
import type { OrderFields } from '../objects/order.ts'
import { Parcel } from '../objects/parcel.ts'
import type { ParcelFields } from '../objects/parcel.ts'

export const DemoParcelSource = ontologyProvider({ serves: Parcel, label: '包裹数据源', description: '按包裹号取包裹和它所在的订单：动作的字段里填了包裹号，引擎靠它换成包裹。' }, class {
  /** Parcels by parcel number. */
  async get(ids: readonly string[]): Promise<Record<string, ParcelFields>> {
    return Object.fromEntries(DEMO_PARCELS.filter(parcel => ids.includes(parcel.id)).map(parcel => [parcel.id, parcel]))
  }

  /** The order of each parcel; a parcel whose order is not in the example data is absent from the answer. */
  async link_order(subjects: readonly ParcelFields[]): Promise<Record<string, OrderFields>> {
    const ordersById = new Map(DEMO_ORDERS.map(order => [order.id, order]))
    return Object.fromEntries(subjects.flatMap(parcel => {
      const order = ordersById.get(parcel.order_id)
      return order === undefined ? [] : [[parcel.id, order]]
    }))
  }
})
