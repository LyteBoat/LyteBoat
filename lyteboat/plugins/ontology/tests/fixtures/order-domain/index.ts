/**
 * The order domain of a made-up online shop: orders, parcels, whether an
 * order may be cancelled, and cancelling it. The engine imports every module
 * under this directory and collects what each one declares.
 * @module @lyteboat/ontology-domain-order
 */

import { ontologyDomain } from '@lyteboat/ontology'

export default ontologyDomain({ label: '订单', description: '虚构网店的订单领域：订单、包裹、能不能取消、取消订单。' })
