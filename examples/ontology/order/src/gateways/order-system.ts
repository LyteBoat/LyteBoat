/**
 * The write entry of the order system.
 * @module @lyteboat/ontology-domain-order/gateways/order-system
 */

import { ontologyGateway } from '@lyteboat/ontology'

function cancelOnce(cancelled: Map<string, string>, idempotencyKey: string, cancelRef: string): string {
  const recorded = cancelled.get(idempotencyKey)
  if (recorded !== undefined) return recorded
  cancelled.set(idempotencyKey, cancelRef)
  return cancelRef
}

export const OrderGateway = ontologyGateway({ label: '订单系统', description: '网店订单系统的写入口。示例里只把取消记在内存里。' }, class {
  /** Idempotency key to cancellation number. */
  readonly cancelled = new Map<string, string>()

  /**
   * Cancel an order. One key cancels once.
   * @returns the cancellation number.
   */
  async cancel(orderId: string, _reason: string, idempotencyKey: string): Promise<string> {
    return cancelOnce(this.cancelled, idempotencyKey, `CANCEL-${orderId}`)
  }

  /**
   * Cancel several parcels of an order. One key cancels once.
   * @returns the cancellation number.
   */
  async cancelParcels(orderId: string, parcelIds: readonly string[], _reason: string, idempotencyKey: string): Promise<string> {
    return cancelOnce(this.cancelled, idempotencyKey, `CANCEL-${orderId}-${parcelIds.join('-')}`)
  }

})
