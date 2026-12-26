/**
 * The order domain under `fixtures/order-domain`, registered the way a
 * compilation registers it: every module's exports under the domain `order`.
 */

import { ontologyActorOf, OntologyRegistry } from '@lyteboat/ontology'
import type { OntologyActor } from '@lyteboat/ontology'
import * as cancelOrder from './fixtures/order-domain/actions/cancel-order.ts'
import * as cancelParcels from './fixtures/order-domain/actions/cancel-parcels.ts'
import * as shipping from './fixtures/order-domain/business-dictionary/shipping.ts'
import * as orderCalculations from './fixtures/order-domain/calculations/order.ts'
import * as orderSystem from './fixtures/order-domain/gateways/order-system.ts'
import * as buyer from './fixtures/order-domain/objects/buyer.ts'
import * as order from './fixtures/order-domain/objects/order.ts'
import * as parcel from './fixtures/order-domain/objects/parcel.ts'
import * as buyerProvider from './fixtures/order-domain/providers/buyer.ts'
import * as orderProvider from './fixtures/order-domain/providers/order.ts'
import * as parcelProvider from './fixtures/order-domain/providers/parcel.ts'
import * as buyerRules from './fixtures/order-domain/rules/buyer.ts'
import * as orderRules from './fixtures/order-domain/rules/order.ts'
import * as parcelRules from './fixtures/order-domain/rules/parcel.ts'
import { OntologyQueryRunner } from '../src/ontology-query-runner.ts'

const ORDER_DOMAIN_MODULES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'order.objects.buyer': buyer,
  'order.objects.order': order,
  'order.objects.parcel': parcel,
  'order.business_dictionary.shipping': shipping,
  'order.calculations.order': orderCalculations,
  'order.rules.buyer': buyerRules,
  'order.rules.order': orderRules,
  'order.rules.parcel': parcelRules,
  'order.actions.cancel_order': cancelOrder,
  'order.actions.cancel_parcels': cancelParcels,
  'order.gateways.order_system': orderSystem,
  'order.providers.buyer': buyerProvider,
  'order.providers.order': orderProvider,
  'order.providers.parcel': parcelProvider,
}

/** A registry holding the order domain. */
export function orderDomainRegistry(): OntologyRegistry {
  const registry = new OntologyRegistry()
  for (const [moduleName, moduleExports] of Object.entries(ORDER_DOMAIN_MODULES)) registry.registerModule('order', moduleName, moduleExports)
  return registry
}

/** A query runner over the order domain, one instance of each provider. */
export function orderDomainRunner(registry: OntologyRegistry = orderDomainRegistry()): OntologyQueryRunner {
  const providers = registry.assets('provider').map(provider => Reflect.construct(provider.declared as new () => object, []))
  return new OntologyQueryRunner(registry, providers)
}

/** The demo data's two buyers. */
export const BUYER_U001: OntologyActor = ontologyActorOf('U001')
export const BUYER_U002: OntologyActor = ontologyActorOf('U002')
