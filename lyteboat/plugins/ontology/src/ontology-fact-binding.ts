/**
 * Which fact each key of a rule's, a calculation's, or a submit function's
 * `facts` names. A fact's name in results (`missing`, evidence) is the name of
 * what it points at, never the key the function receives it under.
 * @module @lyteboat/ontology/ontology-fact-binding
 */

import type { z } from 'zod'
import type { OntologyFact, OntologyRequiredFact } from './ontology-declarations.ts'
import type { OntologyAsset, OntologyRegistry } from './ontology-registry.ts'

/** The names a fact may not take: the caller's params, the idempotency key, and the current user. */
export const ONTOLOGY_CALLER_PARAMS_NAME = 'params'
export const ONTOLOGY_IDEMPOTENCY_KEY_NAME = 'key'
export const ONTOLOGY_ACTOR_NAME = 'actor'

/** What a fact can resolve to. `unresolved`: it names nothing the registry holds, or something this function may not read. */
export type OntologyFactSourceKind =
  | 'subject' | 'link' | 'calculation' | 'business_dictionary' | 'caller_params'
  | 'actor' | 'gateway' | 'idempotency_key' | 'unresolved'

/**
 * One fact of a function and what it resolved to. `key` is the key in
 * `facts`; `name` is the fact's name in results; `refId` is the asset id, or
 * `objectId.linkName` for a link. `optional`: a fact that is not fetched does
 * not count as missing. `paramsSchema`: what the caller's params are validated
 * against, absent when they are passed as given.
 */
export interface OntologyFactSource {
  readonly key: string
  readonly name: string
  readonly kind: OntologyFactSourceKind
  readonly refId: string
  readonly optional: boolean
  readonly paramsSchema: z.ZodType | undefined
}

/**
 * How an object type's name is written as a fact name: lower case with underscores, `OrderLine` as `order_line`.
 * @param objectTypeName - the object type's export name.
 * @returns the fact name.
 */
export function ontologyFactNameOfObjectType(objectTypeName: string): string {
  return objectTypeName.replace(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/gu, '_').toLowerCase()
}

type OntologyBoundFact = Pick<OntologyFactSource, 'name' | 'kind' | 'refId' | 'paramsSchema'>

function unresolvedFact(key: string): OntologyBoundFact {
  return { name: key, kind: 'unresolved', refId: '', paramsSchema: undefined }
}

function bindDeclaredFact(registry: OntologyRegistry, subject: OntologyAsset | undefined, key: string, fact: OntologyRequiredFact, isSubmit: boolean): OntologyBoundFact {
  const bound = (kind: OntologyFactSourceKind, name: string, refId = ''): OntologyBoundFact => ({ name, kind, refId, paramsSchema: undefined })
  switch (fact.ontologyKind) {
    case 'actor':
      return bound('actor', ONTOLOGY_ACTOR_NAME)
    case 'idempotency_key':
      return isSubmit ? bound('idempotency_key', ONTOLOGY_IDEMPOTENCY_KEY_NAME) : unresolvedFact(key)
    case 'caller_params':
      return isSubmit ? unresolvedFact(key) : { name: ONTOLOGY_CALLER_PARAMS_NAME, kind: 'caller_params', refId: '', paramsSchema: fact.schema }
    case 'gateway': {
      const gateway = registry.assetOf(fact)
      return isSubmit && gateway !== undefined ? bound('gateway', key, gateway.assetId) : unresolvedFact(key)
    }
    case 'object':
      return subject !== undefined && subject.declared === fact ? bound('subject', ontologyFactNameOfObjectType(subject.name), subject.assetId) : unresolvedFact(key)
    case 'link': {
      const linked = registry.linkOwner(fact)
      return linked !== undefined && linked.owner === subject ? bound('link', fact.name, linked.linkId) : unresolvedFact(key)
    }
    case 'calculation': {
      const calculation = registry.assetOf(fact)
      const sameSubject = calculation !== undefined && calculation.declaration.kind === 'calculation' && subject !== undefined && calculation.declaration.on === subject.declared
      return sameSubject ? bound('calculation', calculation.name, calculation.assetId) : unresolvedFact(key)
    }
    case 'business_dictionary': {
      const entry = registry.assetOf(fact)
      return entry !== undefined && subject !== undefined && entry.domain === subject.domain ? bound('business_dictionary', entry.name.toLowerCase(), entry.assetId) : unresolvedFact(key)
    }
  }
}

/**
 * List the facts a rule, a calculation, or an action's submit function needs.
 * A rule and a calculation may name the caller's params, the current user,
 * the subject, a link of the subject, another calculation on the subject, and
 * a business dictionary entry of the domain. A submit function may also name
 * a gateway and the idempotency key, and may not name the params.
 * @param registry - the registry the asset is in.
 * @param asset - a rule, a calculation, or an action.
 * @returns the fact sources in the order `facts` lists them.
 * @throws when the asset is none of the three.
 */
export function bindOntologyFacts(registry: OntologyRegistry, asset: OntologyAsset): OntologyFactSource[] {
  const declaration = asset.declaration
  if (declaration.kind !== 'rule' && declaration.kind !== 'calculation' && declaration.kind !== 'action') {
    throw new TypeError(`${asset.assetId} 不是规则、计算或动作`)
  }
  const subject = registry.objectTypeOf(declaration.on)
  const isSubmit = declaration.kind === 'action'
  return Object.entries(declaration.facts).map(([key, fact]: [string, OntologyFact]) => {
    const optional = fact.ontologyKind === 'optional'
    return { key, optional, ...bindDeclaredFact(registry, subject, key, optional ? fact.fact : fact, isSubmit) }
  })
}
