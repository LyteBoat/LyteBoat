/**
 * The order domain's example data, all of it invented.
 * @module @lyteboat/ontology-domain-order/demo-order-data
 */

import type { OrderFields } from './objects/order.ts'
import type { ParcelFields } from './objects/parcel.ts'

/** A buyer is the signed-in user's id. U001 has four orders and SO-1003 is U002's: another user who asks for it gets `forbidden`. */
export const DEMO_ORDERS: readonly OrderFields[] = [
  { id: 'SO-1001', buyer_id: 'U001', item: '帆布双肩包', quantity: 1, unit_price: 129, status: '已发货' },
  { id: 'SO-1002', buyer_id: 'U001', item: '不锈钢保温杯', quantity: 2, unit_price: 39, status: '待发货' },
  { id: 'SO-1003', buyer_id: 'U002', item: '无线键盘', quantity: 1, unit_price: 199, status: '已签收' },
  { id: 'SO-1004', buyer_id: 'U001', item: '陶瓷马克杯', quantity: 3, unit_price: 25, status: '待发货' },
  { id: 'SO-1005', buyer_id: 'U001', item: '实木书架', quantity: 3, unit_price: 89, status: '部分发货' },
]

export const DEMO_PARCELS: readonly ParcelFields[] = [
  { id: 'PK-5001', order_id: 'SO-1001', shipped: true, logistics: '包裹已到达同城分拣中心，预计明天送达' },
  { id: 'PK-5002', order_id: 'SO-1002', shipped: false, logistics: '仓库备货中' },
  { id: 'PK-5003', order_id: 'SO-1003', shipped: true, logistics: '已由本人签收' },
  // SO-1005 ships in three parcels and one has left: the case for cancelling several parcels at once.
  { id: 'PK-5004', order_id: 'SO-1005', shipped: true, logistics: '包裹已离开发货城市，正在运输' },
  { id: 'PK-5005', order_id: 'SO-1005', shipped: false, logistics: '仓库备货中' },
  { id: 'PK-5006', order_id: 'SO-1005', shipped: false, logistics: '仓库备货中' },
]

/** The parcels of these orders cannot be fetched, on purpose: the case for the conclusion "unknown". */
export const DEMO_ORDER_IDS_WITHOUT_PARCEL_DATA: ReadonlySet<string> = new Set(['SO-1004'])
