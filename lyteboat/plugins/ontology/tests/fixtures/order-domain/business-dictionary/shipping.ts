/**
 * The business dictionary of shipping fees.
 * @module @lyteboat/ontology-domain-order/business-dictionary/shipping
 */

import { ontologyBusinessDictionary } from '@lyteboat/ontology'

export const FREE_SHIPPING_FLOOR = ontologyBusinessDictionary(99, { label: '包邮门槛', unit: '元' })
