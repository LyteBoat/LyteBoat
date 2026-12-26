/**
 * The order domain under `fixtures/order-domain`, registered the way a
 * compilation registers it: every module's exports under the domain `order`.
 */

import { ontologyActorOf, OntologyRegistry } from '@lyteboat/ontology'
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
import type { OntologyActor, OntologyGraph } from '@lyteboat/ontology'
import { TsCodeGraph } from '@lyteboat/ontology/code-graph'
import type { OntologyQueryRuntime } from '../src/ontology-agent-query.ts'
import { buildOntologyGraph } from '../src/ontology-graph-builder.ts'
import { OntologyQueryRunner } from '../src/ontology-query-runner.ts'

// Modules in the order the compiler walks the files, each module's exports in the order its source declares them: a module namespace would list them alphabetically.
const ORDER_DOMAIN_MODULES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'order.actions.cancel-order': { CancelOrder: cancelOrder.CancelOrder },
  'order.actions.cancel-parcels': { CancelParcels: cancelParcels.CancelParcels },
  'order.business-dictionary.shipping': { FREE_SHIPPING_FLOOR: shipping.FREE_SHIPPING_FLOOR },
  'order.calculations.order': { order_total: orderCalculations.order_total, shipping_fee: orderCalculations.shipping_fee },
  'order.gateways.order-system': { OrderGateway: orderSystem.OrderGateway },
  'order.objects.buyer': { Buyer: buyer.Buyer },
  'order.objects.order': { Order: order.Order },
  'order.objects.parcel': { Parcel: parcel.Parcel },
  'order.providers.buyer': { DemoBuyerSource: buyerProvider.DemoBuyerSource },
  'order.providers.order': { DemoOrderSource: orderProvider.DemoOrderSource },
  'order.providers.parcel': { DemoParcelSource: parcelProvider.DemoParcelSource },
  'order.rules.buyer': { buyer_is_actor: buyerRules.buyer_is_actor },
  'order.rules.order': {
    order_owned_by_actor: orderRules.order_owned_by_actor,
    parcels_belong_to_order: orderRules.parcels_belong_to_order,
    order_still_open: orderRules.order_still_open,
    no_parcel_shipped: orderRules.no_parcel_shipped,
  },
  'order.rules.parcel': { parcel_order_owned_by_actor: parcelRules.parcel_order_owned_by_actor, parcel_not_shipped: parcelRules.parcel_not_shipped },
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

/** The graph of the order domain, without a code graph. */
export function orderDomainGraph(registry: OntologyRegistry): OntologyGraph {
  return buildOntologyGraph({
    registry,
    codeGraph: new TsCodeGraph({ nodes: [], edges: [] }),
    root: '/ontology',
    versionId: 'v1',
    domains: [{ name: 'order', label: '订单', description: '虚构网店的订单领域：订单、包裹、能不能取消、取消订单。' }],
    moduleFiles: new Map(Object.keys(ORDER_DOMAIN_MODULES).map(moduleName => [moduleName, `${moduleName.replaceAll('.', '/')}.ts`])),
  })
}

/** The order domain compiled: its graph and a runner over its registry. */
export function orderDomainRuntime(): OntologyQueryRuntime {
  const registry = orderDomainRegistry()
  return { graph: orderDomainGraph(registry), queryRunner: orderDomainRunner(registry) }
}

/** The demo data's two buyers. */
export const BUYER_U001: OntologyActor = ontologyActorOf('U001')
export const BUYER_U002: OntologyActor = ontologyActorOf('U002')
