/**
 * How a domain declares its business: object types with their links, rules,
 * calculations, actions, data providers, gateways, business dictionary
 * entries, and the domain itself. A declaring function only marks the value it
 * returns; it writes no global registry, and whoever needs the declarations
 * hands the values to an `OntologyRegistry`. A declared value's name is the
 * name its module exports it under.
 *
 * A rule, a calculation, and a submit function fetch nothing themselves: each
 * names the facts it needs in `facts`, and the engine fetches them and passes
 * them in under the same keys.
 * @module @lyteboat/ontology/ontology-declarations
 */

import { z } from 'zod'
import type { JsonValue } from '@lyteboat/contracts'
import type { OntologyActor } from './ontology-actor.ts'
import type { OntologyDecision, OntologyReceipt } from './ontology-decision.ts'

/** Every object has its primary key in `id`. */
export interface OntologyObjectFields {
  readonly id: string
}

/** A link of an object type: to another object type, one or many. `name` is its key in the owner's `links`. */
export interface OntologyLink<Target extends OntologyObjectFields = OntologyObjectFields, Many extends boolean = boolean> {
  readonly ontologyKind: 'link'
  /** The target object type, or its export name in the same domain. */
  readonly target: string | (() => OntologyObjectType<Target>)
  readonly many: Many
  readonly name: string
}

/** An object type's links by name. */
export type OntologyLinks = Readonly<Record<string, OntologyLink>>

/** A declared object type: the handle rules, links, providers, and actions name it by. */
export interface OntologyObjectType<Fields extends OntologyObjectFields = OntologyObjectFields, Links extends OntologyLinks = OntologyLinks> {
  readonly ontologyKind: 'object'
  readonly fields: z.ZodType<Fields>
  readonly links: Links
}

/** A declared rule, as `requires` names it. */
export interface OntologyRuleHandle {
  readonly ontologyKind: 'rule'
}

/** A declared calculation, as a fact names it. `ontologyValue` exists in the type only. */
export interface OntologyCalculationHandle<Value = unknown> {
  readonly ontologyKind: 'calculation'
  readonly ontologyValue?: Value
}

/** A business dictionary entry: one number or value the business has fixed. */
export interface OntologyBusinessDictionary<Value = unknown> {
  readonly ontologyKind: 'business_dictionary'
  readonly value: Value
  readonly label: string
  readonly unit: string
  /** Both ends are inside the range. */
  readonly bounds: readonly [number, number] | undefined
  readonly aliases: readonly string[]
  readonly internal: boolean
}

/** A declared gateway class: the write entry of a business system, which only a submit function receives. */
export type OntologyGatewayClass<Instance = unknown> = (new () => Instance) & { readonly ontologyKind: 'gateway' }

/** A declared data provider class. */
export type OntologyProviderClass<Instance = unknown> = (new () => Instance) & { readonly ontologyKind: 'provider' }

/** The fact "what the caller filled in": validated against `schema` first, or passed as given without one. */
export interface OntologyParamsFact<Params = Readonly<Record<string, JsonValue>>> {
  readonly ontologyKind: 'caller_params'
  readonly schema: z.ZodType<Params> | undefined
}

/** The fact "the current user". */
export interface OntologyActorFact {
  readonly ontologyKind: 'actor'
}

/** The fact "this execution's idempotency key"; a submit function only. */
export interface OntologyIdempotencyKeyFact {
  readonly ontologyKind: 'idempotency_key'
}

/** A fact that may be missing: the function then receives `undefined` and decides itself. */
export interface OntologyOptionalFact<Fact extends OntologyRequiredFact = OntologyRequiredFact> {
  readonly ontologyKind: 'optional'
  readonly fact: Fact
}

/** What a fact may name, apart from marking it optional. */
export type OntologyRequiredFact =
  | OntologyObjectType
  | OntologyLink
  | OntologyCalculationHandle
  | OntologyBusinessDictionary
  | OntologyParamsFact<unknown>
  | OntologyActorFact
  | OntologyIdempotencyKeyFact
  | OntologyGatewayClass

/**
 * What a fact names: the subject (the `on` object type), a link of the
 * subject, another calculation on the subject, a business dictionary entry of
 * the domain, the caller's params, or the current user; a submit function may
 * also name a gateway and the idempotency key, and may not name the params.
 */
export type OntologyFact = OntologyRequiredFact | OntologyOptionalFact

/** The facts a function needs, by the key it receives each under. */
export type OntologyFacts = Readonly<Record<string, OntologyFact>>

/** What the engine passes for one fact. A one-to-one link with no object at the other end is `null`. */
export type OntologyFactValue<Fact> =
  Fact extends OntologyOptionalFact<infer Inner> ? OntologyFactValue<Inner> | undefined
    : Fact extends OntologyObjectType<infer Fields> ? Fields
      : Fact extends OntologyLink<infer Target, infer Many> ? (Many extends true ? readonly Target[] : Target | null)
        : Fact extends OntologyCalculationHandle<infer Value> ? Value
          : Fact extends OntologyBusinessDictionary<infer Value> ? Value
            : Fact extends OntologyParamsFact<infer Params> ? Params
              : Fact extends OntologyActorFact ? OntologyActor
                : Fact extends OntologyIdempotencyKeyFact ? string
                  : Fact extends OntologyGatewayClass<infer Instance> ? Instance
                    : never

/** The values of {@link OntologyFacts}, under the same keys. */
export type OntologyFactValues<Facts extends OntologyFacts> = { readonly [Key in keyof Facts]: OntologyFactValue<Facts[Key]> }

/** A rule: call it with its facts to judge them, as a test does. */
export type OntologyRule<Facts extends OntologyFacts = OntologyFacts> = OntologyRuleHandle & ((facts: OntologyFactValues<Facts>) => OntologyDecision)

/** A calculation: call it with its facts to compute, as a test does. A value it cannot compute is `unknown(...)`. */
export type OntologyCalculation<Facts extends OntologyFacts = OntologyFacts, Value = unknown> =
  OntologyCalculationHandle<Value> & ((facts: OntologyFactValues<Facts>) => Value | OntologyDecision)

/** A declared action: its fields are what the caller fills in, and `submit` is what a test calls. */
export interface OntologyAction<Fields = unknown, Facts extends OntologyFacts = OntologyFacts> {
  readonly ontologyKind: 'action'
  readonly fields: z.ZodType<Fields>
  submit(actionFields: Fields, facts: OntologyFactValues<Facts>): Promise<OntologyReceipt>
}

/** A domain's own declaration, the default export of its root module. The domain's name is its directory's. */
export interface OntologyDomainDeclaration {
  readonly ontologyKind: 'domain'
  readonly label: string
  readonly description: string
}

/** What `ontologyObject` records. `public`: anyone may read it, no guard rule needed; `internal`: the model cannot see it through the tools. */
export interface OntologyObjectTypeDeclaration {
  readonly kind: 'object'
  readonly label: string
  readonly aliases: readonly string[]
  readonly description: string
  readonly links: OntologyLinks
  readonly idLabel: string
  readonly public: boolean
  readonly internal: boolean
  readonly fields: z.ZodType
}

/**
 * What `ontologyRule` and `ontologyCalculation` record. `guard` (a rule only):
 * the engine judges it before reading or executing the `on` object.
 * `requires` (a rule only): these rules are judged first, and one that does
 * not pass is this rule's conclusion.
 */
export interface OntologyFunctionDeclaration {
  readonly kind: 'rule' | 'calculation'
  readonly on: OntologyObjectType
  readonly label: string
  readonly aliases: readonly string[]
  readonly description: string
  readonly guard: boolean
  readonly internal: boolean
  readonly requires: readonly OntologyRuleHandle[]
  readonly facts: OntologyFacts
  /** The declared function, called with the fact values under the keys of `facts`. */
  readonly evaluate: (factValues: Readonly<Record<string, unknown>>) => unknown
}

/** What `ontologyAction` records. */
export interface OntologyActionDeclaration {
  readonly kind: 'action'
  readonly on: OntologyObjectType
  readonly label: string
  readonly aliases: readonly string[]
  readonly description: string
  readonly requires: readonly OntologyRuleHandle[]
  readonly confirm: boolean
  readonly fields: z.ZodType
  readonly facts: OntologyFacts
  readonly submit: (actionFields: unknown, factValues: Readonly<Record<string, unknown>>) => Promise<OntologyReceipt>
}

/**
 * What `ontologyProvider` records. `fetcherNames`: the methods the class
 * itself declares (`get`, `find`, `link_<name>`, and whatever else it has).
 * `methodsTakingActor`: the fetchers the engine passes the current user to.
 */
export interface OntologyProviderDeclaration {
  readonly kind: 'provider'
  readonly serves: OntologyObjectType
  readonly label: string
  readonly description: string
  readonly fetcherNames: ReadonlySet<string>
  readonly methodsTakingActor: ReadonlySet<string>
}

/** What `ontologyGateway` records. */
export interface OntologyGatewayDeclaration {
  readonly kind: 'gateway'
  readonly label: string
  readonly description: string
}

/** What `ontologyBusinessDictionary` records. */
export interface OntologyBusinessDictionaryDeclaration {
  readonly kind: 'business_dictionary'
  readonly entry: OntologyBusinessDictionary
}

/** The declaration behind a declared value. */
export type OntologyDeclaration =
  | OntologyObjectTypeDeclaration
  | OntologyFunctionDeclaration
  | OntologyActionDeclaration
  | OntologyProviderDeclaration
  | OntologyGatewayDeclaration
  | OntologyBusinessDictionaryDeclaration

const declarationsByValue = new WeakMap<object, OntologyDeclaration>()
const referencedObjectTypes = new WeakMap<object, OntologyObjectType>()

function declare<Declared extends object>(declared: Declared, declaration: OntologyDeclaration): Declared {
  declarationsByValue.set(declared, declaration)
  return declared
}

/**
 * The declaration a value carries.
 * @param exported - any value, such as one export of a domain module.
 * @returns its declaration, or `undefined` for a value no declaring function returned.
 */
export function ontologyDeclarationOf(exported: unknown): OntologyDeclaration | undefined {
  if ((typeof exported !== 'object' && typeof exported !== 'function') || exported === null) return undefined
  return declarationsByValue.get(exported)
}

/** What every labelled declaration takes. */
interface OntologyLabelled {
  /** The Chinese name the model recognizes the entry by. */
  label: string
  aliases?: readonly string[]
  /** One sentence the catalog shows. */
  description: string
}

/**
 * Declare a link inside an object type's `links`.
 * @param target - the target object type behind a function (two object types may point at each other), or its export name in the same domain.
 * @param linkShape - `many: true` for one-to-many.
 * @returns the link; its name is filled in when the object type is declared.
 */
export function ontologyLink<Target extends OntologyObjectFields>(target: string | (() => OntologyObjectType<Target>), linkShape: { many: true }): OntologyLink<Target, true>
export function ontologyLink<Target extends OntologyObjectFields>(target: string | (() => OntologyObjectType<Target>), linkShape?: { many?: false }): OntologyLink<Target, false>
export function ontologyLink<Target extends OntologyObjectFields>(target: string | (() => OntologyObjectType<Target>), linkShape: { many?: boolean } = {}): OntologyLink<Target> {
  return { ontologyKind: 'link', target, many: linkShape.many ?? false, name: '' }
}

/**
 * Declare an object type. Its properties are the fields of a zod object; its
 * links are declared beside them and are not stored on an object.
 * @param objectType - `fields`: the zod object, with `id` the primary key. `idLabel`: what the business calls the object's number, which the catalog tells the model to fill in. `public` and `internal` exclude each other.
 * @returns the object type's handle.
 * @throws when both `public` and `internal` are set.
 */
export function ontologyObject<Fields extends OntologyObjectFields, const Links extends OntologyLinks = Readonly<Record<never, never>>>(objectType: OntologyLabelled & {
  fields: z.ZodType<Fields>
  links?: Links
  idLabel?: string
  public?: boolean
  internal?: boolean
}): OntologyObjectType<Fields, Links> {
  if (objectType.public === true && objectType.internal === true) {
    throw new TypeError(`${objectType.label} 不能同时写 public 和 internal：公开是谁都能读，内部是模型看不到，只留一个`)
  }
  const namedLinks: Record<string, OntologyLink> = {}
  for (const [linkName, link] of Object.entries(objectType.links ?? {})) namedLinks[linkName] = Object.freeze({ ...link, name: linkName })
  const handle = Object.freeze({
    ontologyKind: 'object' as const,
    fields: objectType.fields,
    // The same links the caller wrote, each with its name filled in.
    links: Object.freeze(namedLinks) as Links,
  })
  return declare(handle, {
    kind: 'object',
    label: objectType.label,
    aliases: objectType.aliases ?? [],
    description: objectType.description,
    links: handle.links,
    idLabel: objectType.idLabel ?? '',
    public: objectType.public ?? false,
    internal: objectType.internal ?? false,
    fields: objectType.fields,
  })
}

function refuseAsyncFunction(label: string, declared: (...received: never[]) => unknown): void {
  if (declared.constructor.name === 'AsyncFunction') {
    throw new TypeError(`${label} 不能写成 async 函数：规则和计算是纯函数，要的事实写进 facts，由引擎取好再传进来`)
  }
}

/**
 * Declare a rule: a pure function of its facts that returns a decision.
 * @param rule - `guard: true` makes it a guard rule, judged before the `on` object is read, computed on, judged, or executed. `internal: true` hides it from the model. `requires` lists rules on the same object that must pass first.
 * @returns the rule, callable with its facts.
 * @throws when `decide` is an async function.
 */
export function ontologyRule<const Facts extends OntologyFacts>(rule: OntologyLabelled & {
  on: OntologyObjectType
  guard?: boolean
  internal?: boolean
  requires?: readonly OntologyRuleHandle[]
  facts: Facts
  decide: (facts: OntologyFactValues<Facts>) => OntologyDecision
}): OntologyRule<Facts> {
  refuseAsyncFunction(rule.label, rule.decide)
  const declared = Object.assign((facts: OntologyFactValues<Facts>) => rule.decide(facts), { ontologyKind: 'rule' as const })
  return declare(declared, {
    kind: 'rule',
    on: rule.on,
    label: rule.label,
    aliases: rule.aliases ?? [],
    description: rule.description,
    guard: rule.guard ?? false,
    internal: rule.internal ?? false,
    requires: rule.requires ?? [],
    facts: rule.facts,
    // The engine builds the fact values from `facts`, key by key.
    evaluate: factValues => rule.decide(factValues as OntologyFactValues<Facts>),
  })
}

/**
 * Declare a calculation: a pure function of its facts that returns the computed value.
 * @param calculation - `internal: true` hides it from the model; rules and other calculations still read it.
 * @returns the calculation, callable with its facts.
 * @throws when `compute` is an async function.
 */
export function ontologyCalculation<const Facts extends OntologyFacts, Value>(calculation: OntologyLabelled & {
  on: OntologyObjectType
  internal?: boolean
  facts: Facts
  compute: (facts: OntologyFactValues<Facts>) => Value | OntologyDecision
}): OntologyCalculation<Facts, Value> {
  refuseAsyncFunction(calculation.label, calculation.compute)
  const declared = Object.assign((facts: OntologyFactValues<Facts>) => calculation.compute(facts), { ontologyKind: 'calculation' as const })
  return declare(declared, {
    kind: 'calculation',
    on: calculation.on,
    label: calculation.label,
    aliases: calculation.aliases ?? [],
    description: calculation.description,
    guard: false,
    internal: calculation.internal ?? false,
    requires: [],
    facts: calculation.facts,
    // The engine builds the fact values from `facts`, key by key.
    evaluate: factValues => calculation.compute(factValues as OntologyFactValues<Facts>),
  })
}

/**
 * Declare an action.
 * @param action - `fields`: a strict zod object of what the caller fills in, each field described with `.describe()`. `requires`: the rules that must pass before it is executed. `confirm: true`: the user confirms before the submit. `submit`: writes the business system through a gateway and returns the receipt.
 * @returns the action's handle.
 */
export function ontologyAction<Fields, const Facts extends OntologyFacts>(action: OntologyLabelled & {
  on: OntologyObjectType
  requires?: readonly OntologyRuleHandle[]
  confirm?: boolean
  fields: z.ZodType<Fields>
  facts: Facts
  submit: (actionFields: Fields, facts: OntologyFactValues<Facts>) => Promise<OntologyReceipt>
}): OntologyAction<Fields, Facts> {
  const handle = Object.freeze({ ontologyKind: 'action' as const, fields: action.fields, submit: action.submit })
  return declare(handle, {
    kind: 'action',
    on: action.on,
    label: action.label,
    aliases: action.aliases ?? [],
    description: action.description,
    requires: action.requires ?? [],
    confirm: action.confirm ?? false,
    fields: action.fields,
    facts: action.facts,
    // The engine validates the fields against `fields` and builds the fact values from `facts`.
    submit: (actionFields, factValues) => action.submit(actionFields as Fields, factValues as OntologyFactValues<Facts>),
  })
}

/** The read interface of an object type's data provider: `get`, an optional `find`, and one `link_<name>` per link. */
export type OntologyDataProvider<Fields extends OntologyObjectFields, Links extends OntologyLinks> = {
  /**
   * Fetch objects by primary key.
   * @returns primary key to object; a key that is absent, or whose value is `null`, was not fetched.
   */
  get(ids: readonly string[], actor?: OntologyActor): Promise<Readonly<Record<string, Fields | null>>>
  /**
   * Find objects by the name a user says.
   * @returns the objects whose name matches, the likeliest first; none when nothing matches.
   */
  find?(text: string, actor?: OntologyActor): Promise<readonly Fields[]>
} & {
  /**
   * Fetch one link for a batch of subjects.
   * @returns subject's primary key to the linked objects. An absent key was not fetched. One-to-many: an empty list means none, `null` means not fetched, and the order must be stable. One-to-one: `null` means no linked object.
   */
  readonly [LinkName in keyof Links & string as `link_${LinkName}`]: (subjects: readonly Fields[], actor?: OntologyActor) => Promise<Readonly<Record<string, OntologyFactValue<Links[LinkName]> | null>>>
}

/** The methods a class declares, its base classes' included. */
function methodNamesOf(declaredClass: new () => object): Set<string> {
  const methodNames = new Set<string>()
  // A class's `prototype` is an object by the language; the construct signature alone does not say so.
  for (let prototype: unknown = (declaredClass as unknown as { prototype: object }).prototype; typeof prototype === 'object' && prototype !== null && prototype !== Object.prototype; prototype = Object.getPrototypeOf(prototype)) {
    for (const methodName of Object.getOwnPropertyNames(prototype)) {
      if (methodName !== 'constructor') methodNames.add(methodName)
    }
  }
  return methodNames
}

/** The fetcher names of a provider: `get`, `find`, and `link_<name>`. */
export const ONTOLOGY_OBJECT_FETCHER_NAME = 'get'
export const ONTOLOGY_OBJECT_FINDER_NAME = 'find'
export const ONTOLOGY_LINK_FETCHER_PREFIX = 'link_'

/**
 * Declare the data provider of an object type. A provider only reads. The
 * engine constructs the class once, without arguments.
 * @param provider - `serves`: the object type. `actorMethods`: the fetchers that take the current user as their last argument; the engine does not call one of them when it does not know who the user is, and the fact then counts as not fetched.
 * @param providerClass - the class.
 * @returns the class.
 */
export function ontologyProvider<Fields extends OntologyObjectFields, Links extends OntologyLinks, Instance extends OntologyDataProvider<Fields, Links>>(
  provider: { serves: OntologyObjectType<Fields, Links>; label?: string; description: string; actorMethods?: readonly (keyof Instance & string)[] },
  providerClass: new () => Instance,
): OntologyProviderClass<Instance> {
  const declared = Object.assign(providerClass, { ontologyKind: 'provider' as const })
  return declare(declared, {
    kind: 'provider',
    // The registry looks an object type up by identity; its field types do not matter there.
    serves: provider.serves as unknown as OntologyObjectType,
    label: provider.label ?? '',
    description: provider.description,
    fetcherNames: methodNamesOf(providerClass),
    methodsTakingActor: new Set(provider.actorMethods ?? []),
  })
}

/**
 * Declare a gateway: the write entry of a business system. Only an action's
 * submit function receives it. The engine constructs the class once, without
 * arguments.
 * @param gateway - its label and description.
 * @param gatewayClass - the class.
 * @returns the class.
 */
export function ontologyGateway<Instance>(gateway: { label?: string; description: string }, gatewayClass: new () => Instance): OntologyGatewayClass<Instance> {
  const declared = Object.assign(gatewayClass, { ontologyKind: 'gateway' as const })
  return declare(declared, { kind: 'gateway', label: gateway.label ?? '', description: gateway.description })
}

/**
 * Declare a business dictionary entry: one value the business has fixed.
 * @param value - the value.
 * @param entry - `bounds`: the range the value must be in, both ends included. `internal: true` hides it from the model; rules and calculations still read it.
 * @returns the entry.
 */
export function ontologyBusinessDictionary<const Value>(value: Value, entry: { label?: string; unit?: string; bounds?: readonly [number, number]; aliases?: readonly string[]; internal?: boolean } = {}): OntologyBusinessDictionary<Value> {
  const declared: OntologyBusinessDictionary<Value> = Object.freeze({
    ontologyKind: 'business_dictionary',
    value,
    label: entry.label ?? '',
    unit: entry.unit ?? '',
    bounds: entry.bounds,
    aliases: entry.aliases ?? [],
    internal: entry.internal ?? false,
  })
  return declare(declared, { kind: 'business_dictionary', entry: declared })
}

/**
 * Declare the domain: the default export of the domain's root module.
 * @param domain - the label and the description the catalog's title shows.
 * @returns the declaration.
 */
export function ontologyDomain(domain: { label?: string; description: string }): OntologyDomainDeclaration {
  return Object.freeze({ ontologyKind: 'domain', label: domain.label ?? '', description: domain.description })
}

/** The fact "the current user". */
export const ontologyActor: OntologyActorFact = Object.freeze({ ontologyKind: 'actor' })

/** The fact "this execution's idempotency key", for a submit function. */
export const ontologyIdempotencyKey: OntologyIdempotencyKeyFact = Object.freeze({ ontologyKind: 'idempotency_key' })

/**
 * The fact "what the caller filled in".
 * @param schema - a zod object the caller's params are validated against at the entry; without one they are passed as given.
 * @returns the fact.
 */
export function ontologyParams<Params>(schema: z.ZodType<Params>): OntologyParamsFact<Params>
export function ontologyParams(): OntologyParamsFact
export function ontologyParams(schema?: z.ZodType): OntologyParamsFact<unknown> {
  return Object.freeze({ ontologyKind: 'caller_params', schema })
}

/**
 * Mark a fact optional: when it cannot be fetched the function still runs and receives `undefined`.
 * @param fact - the fact.
 * @returns the optional fact.
 */
export function ontologyOptional<Fact extends OntologyRequiredFact>(fact: Fact): OntologyOptionalFact<Fact> {
  return Object.freeze({ ontologyKind: 'optional', fact })
}

/**
 * A field that references an object by its number. The caller fills in the
 * number; the engine fetches the object through its type's provider and
 * judges its guard rules, so the function receives the object. Only an
 * outermost field may be a reference: `ontologyRef(X)`, `.optional()` on it,
 * or `z.array(ontologyRef(X))`.
 * @param objectType - the referenced object type.
 * @returns the field's schema.
 */
export function ontologyRef<Fields extends OntologyObjectFields>(objectType: OntologyObjectType<Fields>): z.ZodType<Fields, string> {
  const reference = z.string()
  referencedObjectTypes.set(reference, objectType as unknown as OntologyObjectType)
  // The schema parses the number; the engine replaces it with the fetched object before the function runs.
  return reference as unknown as z.ZodType<Fields, string>
}

/**
 * The object type a field's schema references.
 * @param fieldSchema - a zod schema.
 * @returns the object type {@link ontologyRef} was called with, or `undefined` for any other schema.
 */
export function ontologyReferencedObjectType(fieldSchema: z.ZodType): OntologyObjectType | undefined {
  // `.describe()` and `.meta()` return a clone whose parent is the schema they were called on: a described reference is still a reference.
  for (let schema: z.core.$ZodType | undefined = fieldSchema; schema !== undefined; schema = schema._zod.parent) {
    const objectType = referencedObjectTypes.get(schema)
    if (objectType !== undefined) return objectType
  }
  return undefined
}
