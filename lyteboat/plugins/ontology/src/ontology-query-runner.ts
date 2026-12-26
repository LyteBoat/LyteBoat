/**
 * The query and calculation runner: fetch facts by the registry, compute
 * calculations, judge rules, and never call a model.
 *
 * The Chinese reasons are the reference implementation's
 * (`ontology_query_runner.py`), word for word: the model reads them in a
 * result's `reason`.
 * @module @lyteboat/ontology/ontology-query-runner
 */

import type { OntologyActor } from './ontology-actor.ts'
import { accept, isOntologyDecision, reject, unknown } from './ontology-decision.ts'
import type { OntologyDecision } from './ontology-decision.ts'
import { ONTOLOGY_LINK_FETCHER_PREFIX, ONTOLOGY_OBJECT_FETCHER_NAME, ONTOLOGY_OBJECT_FINDER_NAME, ontologyDeclarationOf } from './ontology-declarations.ts'
import {
  illegalOntologyParams,
  lackingOntologyParams,
  mergeOntologyEntryInputs,
  OntologyCallerParams,
  ontologyInternalReferenceLinks,
  ontologyLackingParamErrors,
  ontologyParamErrorsReason,
} from './ontology-entry-inputs.ts'
import type { OntologyEntryInputs, OntologyInputReference } from './ontology-entry-inputs.ts'
import { callWithOntologyFacts, evaluateOntologyRule } from './ontology-evaluation.ts'
import { bindOntologyFacts, ONTOLOGY_CALLER_PARAMS_NAME, ontologyFactNameOfObjectType } from './ontology-fact-binding.ts'
import type { OntologyFactSource, OntologyFactSourceKind } from './ontology-fact-binding.ts'
import { ontologyReferenceIdWords } from './ontology-field-details.ts'
import { OntologyComputeResult, OntologyFactEvidence, OntologyLinkRead, OntologyObjectRead, OntologyObjectSearch, OntologyRuleEvaluation, ontologyValueDigest } from './ontology-query-results.ts'
import type { OntologyParamError } from './ontology-query-results.ts'
import type { OntologyAsset, OntologyRegistry } from './ontology-registry.ts'
import { ontologyDecisionStepOutcome, OntologyRunTrace } from './ontology-run-trace.ts'

const ACTOR_UNKNOWN_REASON = '不知道当前用户是谁'
/** How many candidates a search by name returns unless configured: more than the model can pick from, and the user should narrow the name. */
export const ONTOLOGY_FIND_CANDIDATE_LIMIT = 10
// The facts the graph draws as "reads".
const READ_FACT_KINDS: readonly OntologyFactSourceKind[] = ['subject', 'link', 'calculation', 'business_dictionary']

/** Where the runner writes a handled failure of a provider, a rule, or a calculation. */
export interface OntologyQueryLogger {
  warn(message: string): void
}

/** What a deployment sets on the runner. */
export interface OntologyQueryRunnerSettings {
  /** How many candidates a search by name returns at most. */
  findLimit?: number
  logger?: OntologyQueryLogger
}

type OntologyFetcher = (...received: unknown[]) => unknown

/** One provider instance with its asset id, its link fetchers by link name, and the fetchers that take the current user. */
interface OntologyBoundProvider {
  readonly assetId: string
  readonly instance: object
  readonly objectFetcher: OntologyFetcher
  readonly objectFinder: OntologyFetcher | undefined
  readonly linkFetchers: ReadonlyMap<string, OntologyFetcher>
  readonly methodsTakingActor: ReadonlySet<string>
}

/**
 * One fact as fetched; `evidence` is everything fetching it used. `absent`:
 * the provider said there is none, as opposed to failing or returning
 * nothing. `missingRoots`: only when a calculation was not computed for
 * missing facts, the facts missing at the bottom, name to reason.
 * `stoppedAt`: the provider or the calculation the fetch stopped at; `params`
 * when the caller gave no input, empty when it cannot be told.
 */
export interface OntologyFetchedFact {
  readonly found: boolean
  readonly value: unknown
  readonly reason: string
  readonly evidence: readonly OntologyFactEvidence[]
  readonly absent: boolean
  readonly missingRoots: Readonly<Record<string, string>>
  readonly stoppedAt: string
}

function fetchedFact(fact: Partial<OntologyFetchedFact> & { found: boolean }): OntologyFetchedFact {
  return { value: undefined, reason: '', evidence: [], absent: false, missingRoots: {}, stoppedAt: '', ...fact }
}

function fetchedValue(fact: string, source: string, value: unknown): OntologyFetchedFact {
  const evidence = new OntologyFactEvidence({ fact, source, observedAt: new Date(), found: true, valueDigest: ontologyValueDigest(value) })
  return fetchedFact({ found: true, value, evidence: [evidence] })
}

function notFetched(fact: string, source: string, reason: string): OntologyFetchedFact {
  const evidence = new OntologyFactEvidence({ fact, source, observedAt: new Date(), found: false, reason })
  return fetchedFact({ found: false, reason, evidence: [evidence], stoppedAt: source })
}

/**
 * The facts one function needs, recorded as they are fetched. `facts` holds
 * the fetched values under the keys the function receives them by; `missing`
 * the facts that are missing, by the name results show, with the reason.
 */
export class OntologyGatheredFacts {
  readonly facts: Record<string, unknown> = {}
  readonly missing: Record<string, string> = {}
  readonly evidence: OntologyFactEvidence[] = []
  private readonly stops: string[] = []

  /**
   * Record one fact's fetch. An optional fact that was not fetched is not
   * missing. A calculation that was not computed is recorded as the facts
   * missing at its bottom, each once.
   */
  take(source: OntologyFactSource, fetched: OntologyFetchedFact): void {
    for (const evidence of fetched.evidence) {
      if (!this.evidence.includes(evidence)) this.evidence.push(evidence)
    }
    if (fetched.found) {
      this.facts[source.key] = fetched.value
      return
    }
    if (source.optional) return
    const roots = Object.keys(fetched.missingRoots).length > 0 ? fetched.missingRoots : { [source.name]: fetched.reason }
    for (const [name, reason] of Object.entries(roots)) {
      if (!Object.hasOwn(this.missing, name)) this.missing[name] = reason
    }
    this.stops.push(fetched.stoppedAt)
  }

  /** Whether a required fact is missing. */
  get hasMissing(): boolean {
    return Object.keys(this.missing).length > 0
  }

  /** @returns where it stopped for missing facts: `params` when only the caller's input is missing, and `readerId` when no fetch can be named. */
  stoppedAt(readerId: string): string {
    const fetches = this.stops.filter(stop => stop !== ONTOLOGY_CALLER_PARAMS_NAME)
    if (fetches.length === 0) return ONTOLOGY_CALLER_PARAMS_NAME
    return fetches.find(stop => stop !== '') ?? readerId
  }
}

/** One calculation's result, the facts missing at its bottom when it was not computed for missing facts, and where it stopped. */
interface OntologyComputation {
  readonly computed: OntologyComputeResult
  readonly missingRoots: Readonly<Record<string, string>>
  readonly stoppedAt: string
}

/** One object the caller referenced by number in the inputs, already fetched from its provider. */
export class OntologyReferencedObject {
  constructor(
    readonly field: string,
    readonly objectType: OntologyAsset,
    readonly objectId: string,
    readonly value: unknown,
    readonly evidence: readonly OntologyFactEvidence[] = [],
  ) {}

  /** What a person calls it: the type's label and the number. */
  get words(): string {
    return `${this.objectType.label || this.objectType.assetId} ${this.objectId}`
  }
}

/**
 * The numbers of the inputs replaced by objects. When all were replaced,
 * `given` is the inputs with the objects and `objects` what was fetched.
 * `errors`: a reference field was not filled in with a number. `absent`: the
 * provider said there is no such object. `unknown`: it was not fetched. With
 * any of the three, `given` is as the caller gave it and must not be used.
 */
export class OntologyResolvedReferences {
  readonly given: unknown
  readonly objects: readonly OntologyReferencedObject[]
  readonly errors: readonly OntologyParamError[]
  readonly absent: string
  readonly unknown: string

  constructor(given: unknown, resolved: { objects?: readonly OntologyReferencedObject[]; errors?: readonly OntologyParamError[]; absent?: string; unknown?: string } = {}) {
    this.given = given
    this.objects = resolved.objects ?? []
    this.errors = resolved.errors ?? []
    this.absent = resolved.absent ?? ''
    this.unknown = resolved.unknown ?? ''
  }

  /** Why it was not replaced: no such object, or not fetched; empty when all were replaced. */
  get unresolved(): string {
    return this.absent || this.unknown
  }
}

function isRecord(given: unknown): given is Readonly<Record<string, unknown>> {
  return typeof given === 'object' && given !== null && !Array.isArray(given)
}

function isFilledText(given: unknown): given is string {
  return typeof given === 'string' && given !== ''
}

function objectIdOf(fetchedObject: unknown): string | undefined {
  if (!isRecord(fetchedObject)) return undefined
  const objectId = fetchedObject['id']
  return typeof objectId === 'string' || typeof objectId === 'number' ? String(objectId) : undefined
}

/** A reference field takes numbers only: anything else, an object written out field by field included, is refused. */
function* referenceShapeErrors(name: string, reference: OntologyInputReference, given: unknown): Generator<OntologyParamError> {
  const idWords = ontologyReferenceIdWords(reference.objectType.declared)
  if (!reference.many) {
    if (!isFilledText(given)) yield { name, message: `要填${idWords}` }
    return
  }
  if (!Array.isArray(given)) {
    yield { name, message: `要填列表，每项是${idWords}` }
    return
  }
  for (const [index, givenNumber] of given.entries()) {
    if (!isFilledText(givenNumber)) yield { name: `${name}.${index}`, message: `要填${idWords}` }
  }
}

function errorTypeName(thrown: unknown): string {
  return thrown instanceof Error ? thrown.name : typeof thrown
}

/**
 * Where an error was thrown, innermost. A log carries only the file and the line, which hold no business data.
 * @param thrown - what was caught.
 * @returns `file:line`, or `unknown location`.
 */
export function ontologyRaiseSite(thrown: unknown): string {
  const stack = thrown instanceof Error ? thrown.stack ?? '' : ''
  for (const line of stack.split('\n')) {
    const site = /^\s*at .*?\(?([^()\s]+):(\d+):\d+\)?$/u.exec(line)
    if (site !== null) return `${site[1] ?? ''}:${site[2] ?? ''}`
  }
  return 'unknown location'
}

function missingFactsReason(missing: Readonly<Record<string, string>>): string {
  return `缺少事实：${Object.entries(missing).map(([name, reason]) => `${name}（${reason}）`).join('、')}`
}

function decisionWithReason(decision: OntologyDecision, reason: string): OntologyDecision {
  if (decision.outcome === 'accept') return accept(reason, { notice: decision.notice })
  return decision.outcome === 'reject' ? reject(reason) : unknown(reason, { missing: decision.missing })
}

function methodNamesOf(instance: object): string[] {
  const names = new Set<string>()
  for (let holder: object | null = instance; holder !== null && holder !== Object.prototype; holder = Object.getPrototypeOf(holder) as object | null) {
    for (const name of Object.getOwnPropertyNames(holder)) names.add(name)
  }
  return [...names]
}

function bindOntologyProvider(registry: OntologyRegistry, provider: object): { objectTypeId: string; bound: OntologyBoundProvider } {
  const providerClass: unknown = provider.constructor
  const declaration = ontologyDeclarationOf(providerClass)
  const className = typeof providerClass === 'function' ? providerClass.name : ''
  if (declaration?.kind !== 'provider' || typeof providerClass !== 'function') throw new TypeError(`${className || '这个数据源'} 没有用 ontologyProvider 声明`)
  const providerAsset = registry.assetOf(providerClass)
  if (providerAsset === undefined) throw new TypeError(`数据源 ${className} 没有登记`)
  const objectType = registry.objectTypeOf(declaration.serves)
  if (objectType === undefined) throw new TypeError(`数据源 ${providerAsset.assetId} 供的对象类型没有登记`)
  // A provider's fetchers are found by the naming convention: a link fetcher's name follows the link's, so no interface can list them.
  const methods = provider as Readonly<Record<string, unknown>>
  const fetcherNamed = (name: string): OntologyFetcher | undefined => {
    const method = methods[name]
    return typeof method === 'function' ? (...received) => Reflect.apply(method, provider, received) as unknown : undefined
  }
  const objectFetcher = fetcherNamed(ONTOLOGY_OBJECT_FETCHER_NAME)
  if (objectFetcher === undefined) throw new TypeError(`数据源 ${providerAsset.assetId} 没有 ${ONTOLOGY_OBJECT_FETCHER_NAME} 方法`)
  const linkFetchers = new Map<string, OntologyFetcher>()
  for (const name of methodNamesOf(provider)) {
    const linkFetcher = name.startsWith(ONTOLOGY_LINK_FETCHER_PREFIX) ? fetcherNamed(name) : undefined
    if (linkFetcher !== undefined) linkFetchers.set(name.slice(ONTOLOGY_LINK_FETCHER_PREFIX.length), linkFetcher)
  }
  return {
    objectTypeId: objectType.assetId,
    bound: {
      assetId: providerAsset.assetId,
      instance: provider,
      objectFetcher,
      objectFinder: fetcherNamed(ONTOLOGY_OBJECT_FINDER_NAME),
      linkFetchers,
      methodsTakingActor: declaration.methodsTakingActor,
    },
  }
}

/**
 * The extra arguments of one fetcher call: a fetcher declared in `actorMethods` takes the current user last.
 * @returns the arguments, or `undefined` when the fetcher needs the current user and nobody knows who it is: the call is then not made.
 */
function providerActorArguments(provider: OntologyBoundProvider, methodName: string, actor: OntologyActor | undefined): unknown[] | undefined {
  if (!provider.methodsTakingActor.has(methodName)) return []
  return actor === undefined ? undefined : [actor]
}

/** What every request of one runner shares. */
interface OntologyQueryEngine {
  readonly registry: OntologyRegistry
  readonly providers: ReadonlyMap<string, OntologyBoundProvider>
  readonly guardRuleIds: ReadonlyMap<string, readonly string[]>
  readonly logger: OntologyQueryLogger | undefined
}

async function fetchLinkFromProvider(
  engine: OntologyQueryEngine,
  provider: OntologyBoundProvider,
  link: { refId: string; name: string; many: boolean },
  subject: unknown,
  actor: OntologyActor | undefined,
): Promise<OntologyFetchedFact> {
  const method = `${ONTOLOGY_LINK_FETCHER_PREFIX}${link.name}`
  const fetcher = provider.linkFetchers.get(link.name)
  if (fetcher === undefined) return notFetched(link.name, provider.assetId, `数据源没有 ${method} 方法`)
  const actorArguments = providerActorArguments(provider, method, actor)
  if (actorArguments === undefined) return notFetched(link.name, provider.assetId, ACTOR_UNKNOWN_REASON)
  let related: unknown
  try {
    related = await fetcher([subject], ...actorArguments)
  } catch (thrown) {
    engine.logger?.warn(`lyteboat ontology: provider ${provider.assetId} failed to get link ${link.refId}: ${errorTypeName(thrown)} at ${ontologyRaiseSite(thrown)}`)
    return notFetched(link.name, provider.assetId, `数据源出错：${errorTypeName(thrown)}`)
  }
  const subjectId = objectIdOf(subject)
  if (!isRecord(related) || subjectId === undefined || !Object.hasOwn(related, subjectId)) return notFetched(link.name, provider.assetId, '数据源没有返回这条关系')
  const linked = related[subjectId]
  // A one-to-many `null` is not "none": read as an empty list, a rule would conclude on data that was not fetched.
  if (link.many && (linked === null || linked === undefined)) return notFetched(link.name, provider.assetId, '数据源没有返回这条关系')
  return fetchedValue(link.name, provider.assetId, linked ?? null)
}

/** One request: one object and one link are fetched once, one calculation is computed once, one rule is judged once. */
export class OntologyQueryRequest {
  readonly trace: OntologyRunTrace
  private readonly guardDecisions = new Map<string, OntologyDecision>()
  private readonly objects = new Map<string, OntologyFetchedFact>()
  private readonly links = new Map<string, OntologyFetchedFact>()
  private readonly calculations = new Map<string, OntologyComputation>()
  private readonly computing: string[] = []
  private readonly rules = new Map<string, OntologyRuleEvaluation>()
  private readonly judging: string[] = []

  /** Opened by {@link OntologyQueryRunner.openRequest}. */
  constructor(
    private readonly engine: OntologyQueryEngine,
    private readonly subjectId: string,
    private readonly callerParams: OntologyCallerParams,
    private readonly actor: OntologyActor | undefined,
    trace: OntologyRunTrace | undefined,
  ) {
    this.trace = trace ?? new OntologyRunTrace()
  }

  /**
   * Judge the guard rules on the entry's object: the first conclusion that is
   * not accepted, the later ones not judged; accepted when all pass. Only
   * this request's subject is judged, not the objects reached over links.
   * When the provider says there is no such object there is nothing to
   * guard: accepted, and the caller hands back "none".
   */
  async guardSubject(objectType: OntologyAsset): Promise<OntologyDecision> {
    let cached = this.guardDecisions.get(objectType.assetId)
    if (cached === undefined) {
      cached = await this.judgeGuardRules(objectType)
      this.guardDecisions.set(objectType.assetId, cached)
    }
    return cached
  }

  private async judgeGuardRules(objectType: OntologyAsset): Promise<OntologyDecision> {
    const guardRuleIds = this.engine.guardRuleIds.get(objectType.assetId) ?? []
    if (guardRuleIds.length === 0 || (await this.readObject(objectType)).absent) return accept()
    for (const ruleId of guardRuleIds) {
      const evaluation = await this.evaluateRule(ruleId)
      this.traceRule(ruleId, 'applies_to', objectType.assetId, evaluation)
      if (evaluation.decision.outcome !== 'accept') {
        this.trace.stop(evaluation.stoppedAt || ruleId, { missed: evaluation.decision.outcome === 'unknown' })
        return evaluation.decision
      }
    }
    return accept()
  }

  /** Record a line through a rule. A conclusion an upstream rule drew is not this rule's own, and is not recorded. */
  private traceRule(sourceId: string, kind: 'applies_to' | 'requires', targetId: string, evaluation: OntologyRuleEvaluation): void {
    if (evaluation.decidedBy === evaluation.ruleId) this.trace.add(sourceId, kind, targetId, ontologyDecisionStepOutcome(evaluation.decision))
  }

  /** The entry's object was fetched elsewhere (a candidate found by name): remember it and do not fetch it again. */
  takeFetchedSubject(objectType: OntologyAsset, fetchedObject: unknown): void {
    const provider = this.engine.providers.get(objectType.assetId)
    this.objects.set(objectType.assetId, fetchedValue(ontologyFactNameOfObjectType(objectType.name), provider?.assetId ?? '', fetchedObject))
  }

  /** @returns this request's subject as an object of `objectType`, fetched once. */
  async readObject(objectType: OntologyAsset): Promise<OntologyFetchedFact> {
    let cached = this.objects.get(objectType.assetId)
    if (cached === undefined) {
      cached = await this.tracedFetch(objectType.assetId, () => this.fetchObject(objectType))
      if (cached.absent) this.trace.markAbsent()
      this.objects.set(objectType.assetId, cached)
    }
    return cached
  }

  /** Await one fetch and record the line from the provider to the object type. Without a provider there is no such line. */
  private async tracedFetch(objectTypeId: string, fetch: () => Promise<OntologyFetchedFact>): Promise<OntologyFetchedFact> {
    const provider = this.engine.providers.get(objectTypeId)
    if (provider === undefined) return fetch()
    const fetched = await this.trace.fetching(provider.assetId, objectTypeId, fetch)
    this.trace.addRead(provider.assetId, 'serves', objectTypeId, { found: fetched.found || fetched.absent })
    return fetched
  }

  private async fetchObject(objectType: OntologyAsset): Promise<OntologyFetchedFact> {
    const fact = ontologyFactNameOfObjectType(objectType.name)
    const provider = this.engine.providers.get(objectType.assetId)
    if (provider === undefined) return notFetched(fact, '', '没有数据源')
    const actorArguments = providerActorArguments(provider, ONTOLOGY_OBJECT_FETCHER_NAME, this.actor)
    if (actorArguments === undefined) return notFetched(fact, provider.assetId, ACTOR_UNKNOWN_REASON)
    let found: unknown
    try {
      found = await provider.objectFetcher([this.subjectId], ...actorArguments)
    } catch (thrown) {
      this.engine.logger?.warn(`lyteboat ontology: provider ${provider.assetId} failed to get ${objectType.assetId}: ${errorTypeName(thrown)} at ${ontologyRaiseSite(thrown)}`)
      return notFetched(fact, provider.assetId, `数据源出错：${errorTypeName(thrown)}`)
    }
    if (!isRecord(found)) return notFetched(fact, provider.assetId, '数据源出错：get 交回的不是映射')
    const fetchedObject = found[this.subjectId]
    if (fetchedObject === null || fetchedObject === undefined) return { ...notFetched(fact, provider.assetId, '数据源没有返回这个对象'), absent: true }
    return fetchedValue(fact, provider.assetId, fetchedObject)
  }

  /** Fetch one link of the subject; `linkRefId` is written `objectId.linkName`. */
  async readLink(linkRefId: string): Promise<OntologyFetchedFact> {
    let cached = this.links.get(linkRefId)
    if (cached === undefined) {
      cached = await this.fetchLink(linkRefId)
      this.links.set(linkRefId, cached)
    }
    return cached
  }

  private async fetchLink(linkRefId: string): Promise<OntologyFetchedFact> {
    const separator = linkRefId.lastIndexOf('.')
    const objectTypeId = linkRefId.slice(0, Math.max(separator, 0))
    const linkName = linkRefId.slice(separator + 1)
    const objectType = this.engine.registry.asset(objectTypeId)
    const link = objectType?.declaration.kind === 'object' ? objectType.declaration.links[linkName] : undefined
    if (objectType === undefined || objectType.declaration.kind !== 'object') return fetchedFact({ found: false, reason: `没有这个对象类型：${objectTypeId}` })
    const subject = await this.readObject(objectType)
    if (!subject.found) return fetchedFact({ found: false, reason: `主体没取到：${subject.reason}`, evidence: subject.evidence, stoppedAt: subject.stoppedAt })
    const provider = this.engine.providers.get(objectTypeId)
    if (provider === undefined || link === undefined) return fetchedFact({ found: false, reason: `没有这条关系：${linkRefId}`, evidence: subject.evidence })
    const fetched = await this.tracedFetch(objectTypeId, () => fetchLinkFromProvider(this.engine, provider, { refId: linkRefId, name: linkName, many: link.many }, subject.value, this.actor))
    return { ...fetched, evidence: [...subject.evidence, ...fetched.evidence] }
  }

  /** Compute one calculation on the subject, once. */
  async compute(calculationId: string): Promise<OntologyComputeResult> {
    const computation = await this.computed(calculationId)
    if (!computation.computed.known) this.trace.stop(computation.stoppedAt || calculationId, { missed: true })
    return computation.computed
  }

  private async computed(calculationId: string): Promise<OntologyComputation> {
    const cached = this.calculations.get(calculationId)
    if (cached !== undefined) return cached
    const asset = this.engine.registry.asset(calculationId)
    if (asset === undefined || asset.kind !== 'calculation') return this.notComputed(calculationId, `没有这条计算：${calculationId}`)
    if (this.computing.includes(calculationId)) {
      const cycle = this.computing.slice(this.computing.indexOf(calculationId))
      return this.notComputed(calculationId, `计算循环依赖：${[...cycle, calculationId].join(' → ')}`)
    }
    this.computing.push(calculationId)
    let gathered: OntologyGatheredFacts
    try {
      gathered = await this.gatherFacts(asset)
    } finally {
      this.computing.pop()
    }
    const computation = this.callCalculation(asset, gathered)
    this.calculations.set(calculationId, computation)
    return computation
  }

  private notComputed(calculationId: string, reason: string, missingRoots: Readonly<Record<string, string>> = {}, evidence: readonly OntologyFactEvidence[] = [], stoppedAt = ''): OntologyComputation {
    const computed = new OntologyComputeResult({ calculationId, subjectId: this.subjectId, known: false, reason, missing: Object.keys(missingRoots), evidence })
    return { computed, missingRoots: { ...missingRoots }, stoppedAt: stoppedAt || calculationId }
  }

  private callCalculation(asset: OntologyAsset, gathered: OntologyGatheredFacts): OntologyComputation {
    const evidence = [...gathered.evidence]
    if (gathered.hasMissing) return this.notComputed(asset.assetId, missingFactsReason(gathered.missing), gathered.missing, evidence, gathered.stoppedAt(asset.assetId))
    if (asset.declaration.kind !== 'calculation') return this.notComputed(asset.assetId, `没有这条计算：${asset.assetId}`)
    let computedValue: unknown
    try {
      computedValue = callWithOntologyFacts(asset.declaration, gathered.facts).value
    } catch (thrown) {
      this.engine.logger?.warn(`lyteboat ontology: calculation ${asset.assetId} raised ${errorTypeName(thrown)} at ${ontologyRaiseSite(thrown)}`)
      return this.notComputed(asset.assetId, `计算执行出错：${errorTypeName(thrown)}`, {}, evidence)
    }
    if (isOntologyDecision(computedValue)) {
      if (computedValue.outcome !== 'unknown') return this.notComputed(asset.assetId, '计算不能返回通过或不通过，只能返回算出的值或 unknown', {}, evidence)
      const reason = computedValue.reason
      return this.notComputed(asset.assetId, reason, Object.fromEntries(computedValue.missing.map(name => [name, reason])), evidence)
    }
    return {
      computed: new OntologyComputeResult({ calculationId: asset.assetId, subjectId: this.subjectId, known: true, value: computedValue, evidence }),
      missingRoots: {},
      stoppedAt: '',
    }
  }

  /**
   * Judge one rule, once. The rules it `requires` are judged first: when one
   * does not pass or is unknown, this rule has the same conclusion, reason,
   * and evidence, and its own function does not run.
   */
  async evaluateRule(ruleId: string): Promise<OntologyRuleEvaluation> {
    const cached = this.rules.get(ruleId)
    if (cached !== undefined) return cached
    const asset = this.engine.registry.asset(ruleId)
    if (asset === undefined || asset.kind !== 'rule') return new OntologyRuleEvaluation({ ruleId, subjectId: this.subjectId, decision: unknown(`没有这条规则：${ruleId}`) })
    if (this.judging.includes(ruleId)) {
      const cycle = this.judging.slice(this.judging.indexOf(ruleId))
      return new OntologyRuleEvaluation({ ruleId, subjectId: this.subjectId, decision: unknown(`规则循环依赖：${[...cycle, ruleId].join(' → ')}`) })
    }
    this.judging.push(ruleId)
    let unmet: OntologyRuleEvaluation | undefined
    try {
      unmet = await this.firstUnmetRequiredRule(asset)
    } finally {
      this.judging.pop()
    }
    const evaluation = unmet === undefined
      ? await this.judgeRule(asset)
      : new OntologyRuleEvaluation({ ruleId, subjectId: this.subjectId, decision: unmet.decision, evidence: unmet.evidence, decidedBy: unmet.decidedBy, stoppedAt: unmet.stoppedAt })
    this.rules.set(ruleId, evaluation)
    return evaluation
  }

  /** @returns the notices of the rules this request judged and accepted, in the order judged, each sentence once. */
  notices(): string[] {
    const notices = new Set<string>()
    for (const evaluation of this.rules.values()) {
      if (evaluation.decision.outcome === 'accept' && evaluation.decision.notice !== '') notices.add(evaluation.decision.notice)
    }
    return [...notices]
  }

  private async firstUnmetRequiredRule(rule: OntologyAsset): Promise<OntologyRuleEvaluation | undefined> {
    if (rule.declaration.kind !== 'rule') return undefined
    for (const requiredRule of rule.declaration.requires) {
      // A rule that is not registered cannot be judged: judging the empty id gives unknown.
      const evaluation = await this.evaluateRule(this.engine.registry.assetOf(requiredRule)?.assetId ?? '')
      this.traceRule(rule.assetId, 'requires', evaluation.ruleId, evaluation)
      if (evaluation.decision.outcome !== 'accept') return evaluation
    }
    return undefined
  }

  private async judgeRule(asset: OntologyAsset): Promise<OntologyRuleEvaluation> {
    const ruleId = asset.assetId
    const gathered = await this.gatherFacts(asset)
    let stoppedAt = ruleId
    let decision: OntologyDecision
    if (gathered.hasMissing) {
      stoppedAt = gathered.stoppedAt(ruleId)
      decision = unknown(missingFactsReason(gathered.missing), { missing: Object.keys(gathered.missing) })
    } else if (asset.declaration.kind !== 'rule') {
      decision = unknown(`没有这条规则：${ruleId}`)
    } else {
      try {
        decision = evaluateOntologyRule(asset.name, asset.declaration, gathered.facts)
      } catch (thrown) {
        this.engine.logger?.warn(`lyteboat ontology: rule ${ruleId} raised ${errorTypeName(thrown)} at ${ontologyRaiseSite(thrown)}`)
        decision = unknown(`规则执行出错：${errorTypeName(thrown)}`)
      }
    }
    return new OntologyRuleEvaluation({
      ruleId,
      subjectId: this.subjectId,
      decision,
      evidence: [...gathered.evidence],
      decidedBy: ruleId,
      stoppedAt: decision.outcome === 'accept' ? '' : stoppedAt,
    })
  }

  private async gatherFacts(asset: OntologyAsset): Promise<OntologyGatheredFacts> {
    const gathered = new OntologyGatheredFacts()
    for (const source of bindOntologyFacts(this.engine.registry, asset)) gathered.take(source, await this.fetchFact(source, asset.assetId))
    return gathered
  }

  /**
   * Fetch one fact by its source. A gateway and the idempotency key are not this request's to give: they count as not fetched.
   * @param source - the fact's source.
   * @param readerId - the rule, the calculation, or the action that reads it.
   * @returns the fetch.
   */
  async fetchFact(source: OntologyFactSource, readerId: string): Promise<OntologyFetchedFact> {
    const fetched = await this.fetchFactOfSource(source)
    if (READ_FACT_KINDS.includes(source.kind)) this.trace.addRead(readerId, 'reads', source.refId, { found: fetched.found || fetched.absent })
    return fetched
  }

  private async fetchFactOfSource(source: OntologyFactSource): Promise<OntologyFetchedFact> {
    switch (source.kind) {
      case 'subject': {
        const objectType = this.engine.registry.asset(source.refId)
        return objectType === undefined ? fetchedFact({ found: false, reason: `没有这个对象类型：${source.refId}` }) : this.readObject(objectType)
      }
      case 'link':
        return this.readLink(source.refId)
      case 'calculation': {
        const computation = await this.computed(source.refId)
        const { known, value, reason, evidence } = computation.computed
        return fetchedFact({ found: known, value, reason, evidence, missingRoots: computation.missingRoots, stoppedAt: computation.stoppedAt })
      }
      case 'business_dictionary':
        return this.readBusinessDictionary(source)
      case 'caller_params':
        return this.readCallerParams(source)
      case 'actor':
        return this.actor === undefined ? fetchedFact({ found: false, reason: ACTOR_UNKNOWN_REASON }) : fetchedFact({ found: true, value: this.actor })
      case 'unresolved':
        return fetchedFact({ found: false, reason: '参数名对不到任何事实' })
      case 'gateway':
      case 'idempotency_key':
        return fetchedFact({ found: false, reason: `规则和计算拿不到这类事实：${source.kind}` })
    }
  }

  private readBusinessDictionary(source: OntologyFactSource): OntologyFetchedFact {
    const asset = this.engine.registry.asset(source.refId)
    if (asset === undefined || asset.declaration.kind !== 'business_dictionary') return fetchedFact({ found: false, reason: `没有这项业务字典：${source.refId}` })
    return fetchedValue(source.name, asset.assetId, asset.declaration.entry.value)
  }

  /**
   * The caller's inputs by the schema this place names; without a schema, as
   * given. Wrong and missing inputs were handed back at the entry, by a query
   * and by an execution alike, and do not reach here.
   */
  private readCallerParams(source: OntologyFactSource): OntologyFetchedFact {
    const notGiven = `调用方没有给 ${ONTOLOGY_CALLER_PARAMS_NAME}`
    if (source.paramsSchema === undefined) {
      const given = this.callerParams.given
      if (given === undefined || given === null) return fetchedFact({ found: false, reason: notGiven, stoppedAt: ONTOLOGY_CALLER_PARAMS_NAME })
      return fetchedFact({ found: true, value: given })
    }
    const checked = this.callerParams.ofModel(source.paramsSchema)
    if (checked.absent && source.optional) return fetchedFact({ found: false, reason: notGiven })
    if (checked.lacking.length > 0 || checked.errors.length > 0) {
      return fetchedFact({ found: false, reason: ontologyParamErrorsReason(checked.errors, checked.lacking), stoppedAt: ONTOLOGY_CALLER_PARAMS_NAME })
    }
    return fetchedFact({ found: true, value: checked.value })
  }
}

/** The caller's inputs after the entry: validated, with the references resolved, and the reason when some are wrong. */
interface OntologyAdmittedParams {
  readonly callerParams: OntologyCallerParams
  readonly resolved: OntologyResolvedReferences
  readonly illegalReason: string
}

/**
 * Given a registry and data providers: read an object, read a link, compute a
 * calculation, judge rules.
 *
 * Each of the four first judges the guard rules on the entry's object: not
 * passed, the result is `forbidden` and carries only the reason; unknown, the
 * result is handed back as not fetched. `actor` is the current user; without
 * one, a guard rule that needs it is unknown. Computing and judging validate
 * the caller's inputs once at the entry; when they fail, nothing is computed
 * or judged and the result carries `paramErrors`: the wrong ones each named,
 * or `paramsLacking` with the missing paths in `missing`. A schema given in
 * part is not computed with defaults. An object the inputs reference by
 * number is replaced by the object before validation and passes its guard
 * too, see {@link OntologyQueryRunner.guardReference}; when its provider says
 * there is none, the result is `referenceAbsent`. Each call builds its own
 * request cache; calls share no fetched data. A `trace`, when given, records
 * the lines walked and where the call stopped.
 */
export class OntologyQueryRunner {
  private readonly engine: OntologyQueryEngine
  private readonly entryInputs = new Map<string, OntologyEntryInputs>()
  private readonly findLimit: number

  /**
   * @param registry - the registry of one compilation.
   * @param providers - one instance of each data provider class.
   * @param runnerSettings - the candidate limit and the logger.
   * @throws when a provider is not declared or registered, or two providers serve one object type.
   */
  constructor(registry: OntologyRegistry, providers: Iterable<object>, runnerSettings: OntologyQueryRunnerSettings = {}) {
    const boundProviders = new Map<string, OntologyBoundProvider>()
    for (const provider of providers) {
      const { objectTypeId, bound } = bindOntologyProvider(registry, provider)
      const existing = boundProviders.get(objectTypeId)
      if (existing !== undefined) throw new TypeError(`对象类型 ${objectTypeId} 有两个数据源：${existing.assetId} 和 ${bound.assetId}`)
      boundProviders.set(objectTypeId, bound)
    }
    const guardRuleIds = new Map(registry.assets('object').map(objectType => [objectType.assetId, registry.guardRulesOn(objectType).map(guard => guard.assetId)]))
    this.engine = { registry, providers: boundProviders, guardRuleIds, logger: runnerSettings.logger }
    this.findLimit = runnerSettings.findLimit ?? ONTOLOGY_FIND_CANDIDATE_LIMIT
    for (const kind of ['rule', 'calculation', 'action'] as const) {
      for (const entry of registry.assets(kind)) this.entryInputs.set(entry.assetId, mergeOntologyEntryInputs(registry, entry))
    }
  }

  /**
   * Validate the caller's inputs once at the entry, against the merged input tables of these entries.
   * @param entryIds - the entries.
   * @param given - for a query the object the caller filled in, for an execution the action's validated fields, `undefined` when nothing.
   * @returns the validated inputs, the wrong ones, and the missing paths. With either of the last two the entry goes no further: wrong inputs answer `invalid`, missing ones are asked of the user.
   */
  checkCallerParams(entryIds: readonly string[], given: unknown): { callerParams: OntologyCallerParams; illegal: OntologyParamError[]; lacking: string[] } {
    const callerParams = new OntologyCallerParams(given)
    const inputs = entryIds.flatMap(entryId => this.entryInputs.get(entryId) ?? [])
    return { callerParams, illegal: illegalOntologyParams(inputs, callerParams), lacking: lackingOntologyParams(inputs, callerParams) }
  }

  /** @returns an entry's object reference fields: field name to the referenced object type. */
  entryReferences(entryId: string): ReadonlyMap<string, OntologyInputReference> {
    return this.entryInputs.get(entryId)?.references ?? new Map<string, OntologyInputReference>()
  }

  /**
   * Replace the numbers the caller filled into reference fields by the objects, through their providers, before validation.
   * @param entryIds - the entries whose reference fields count.
   * @param given - what the caller gave; handed back as it is when it is not an object or the entries have no reference field. A field that is not filled in, or filled in with `null`, is left alone.
   * @param actor - the current user.
   * @param trace - records the fetches.
   * @returns the replaced inputs, or why they were not replaced.
   */
  async resolveReferences(entryIds: readonly string[], given: unknown, actor?: OntologyActor, trace: OntologyRunTrace = new OntologyRunTrace()): Promise<OntologyResolvedReferences> {
    if (!isRecord(given)) return new OntologyResolvedReferences(given)
    const references = new Map<string, OntologyInputReference>()
    for (const entryId of entryIds) {
      for (const [name, reference] of this.entryReferences(entryId)) {
        if (given[name] !== undefined && given[name] !== null) references.set(name, reference)
      }
    }
    const errors = [...references].flatMap(([name, reference]) => [...referenceShapeErrors(name, reference, given[name])])
    if (errors.length > 0) return new OntologyResolvedReferences(given, { errors })
    const resolved: Record<string, unknown> = { ...given }
    const objects: OntologyReferencedObject[] = []
    for (const [name, reference] of references) {
      const givenNumbers = given[name]
      const fetchedObjects: unknown[] = []
      for (const objectId of Array.isArray(givenNumbers) ? givenNumbers.map(String) : [String(givenNumbers)]) {
        const referenced = await this.fetchReference(entryIds, name, reference.objectType, objectId, actor, trace)
        if (!(referenced instanceof OntologyReferencedObject)) return new OntologyResolvedReferences(given, referenced)
        objects.push(referenced)
        fetchedObjects.push(referenced.value)
      }
      resolved[name] = reference.many ? fetchedObjects : fetchedObjects[0]
    }
    return new OntologyResolvedReferences(resolved, { objects })
  }

  private async fetchReference(
    entryIds: readonly string[],
    name: string,
    objectType: OntologyAsset,
    objectId: string,
    actor: OntologyActor | undefined,
    trace: OntologyRunTrace,
  ): Promise<OntologyReferencedObject | { absent: string } | { unknown: string }> {
    const request = this.openRequest(objectId, new OntologyCallerParams(), actor, trace)
    const fetched = await request.readObject(objectType)
    for (const entryId of entryIds) {
      if (this.entryReferences(entryId).has(name)) trace.addRead(entryId, 'reads', objectType.assetId, { found: fetched.found || fetched.absent })
    }
    const referenced = new OntologyReferencedObject(name, objectType, objectId, fetched.value, fetched.evidence)
    if (fetched.absent) return { absent: `没有这个${objectType.label}：${objectId}` }
    if (!fetched.found) {
      trace.stop(fetched.stoppedAt || objectType.assetId, { missed: true })
      return { unknown: `${referenced.words} 没取到：${fetched.reason}` }
    }
    return referenced
  }

  /** Open a request whose subject is the referenced object; it was fetched already and is not fetched again. */
  openReferenceRequest(referenced: OntologyReferencedObject, callerParams: OntologyCallerParams, actor?: OntologyActor, trace?: OntologyRunTrace): OntologyQueryRequest {
    const request = this.openRequest(referenced.objectId, callerParams, actor, trace)
    request.takeFetchedSubject(referenced.objectType, referenced.value)
    return request
  }

  /**
   * Judge whether the current user may use an object the inputs reference;
   * a reason that does not pass names which one. Its type's guard rules are
   * judged when it has any. An internal object without guard rules belongs
   * with the subject: it has to be among the subject's links to its type.
   * Any other object anyone may read, and passes.
   * @param referenced - the referenced object.
   * @param referenceRequest - the request whose subject is the referenced object.
   * @param subjectRequest - the request of the entry's subject.
   * @param subjectType - the entry's object type, if any.
   * @returns the decision.
   */
  async guardReference(referenced: OntologyReferencedObject, referenceRequest: OntologyQueryRequest, subjectRequest: OntologyQueryRequest, subjectType: OntologyAsset | undefined): Promise<OntologyDecision> {
    const objectType = referenced.objectType
    const trace = subjectRequest.trace
    const guard = await referenceRequest.guardSubject(objectType)
    if (guard.outcome !== 'accept') return decisionWithReason(guard, `${referenced.words}：${guard.reason}`)
    const hasGuardRules = (this.engine.guardRuleIds.get(objectType.assetId) ?? []).length > 0
    if (hasGuardRules || objectType.declaration.kind !== 'object' || !objectType.declaration.internal) return guard
    if (subjectType === undefined) {
      trace.stop(objectType.assetId, { missed: false })
      return reject(`${referenced.words} 不属于主对象`)
    }
    const subjectLabel = subjectType.label || '主对象'
    for (const linkName of ontologyInternalReferenceLinks(this.engine.registry, subjectType, objectType)) {
      const related = await subjectRequest.readLink(`${subjectType.assetId}.${linkName}`)
      if (!related.found) {
        trace.stop(related.stoppedAt || objectType.assetId, { missed: true })
        return unknown(`没查到${referenced.words} 属不属于这个${subjectLabel}：${related.reason}`)
      }
      const linkedObjects: readonly unknown[] = Array.isArray(related.value) ? related.value : [related.value]
      if (linkedObjects.some(linked => objectIdOf(linked) === referenced.objectId)) return guard
    }
    trace.stop(objectType.assetId, { missed: false })
    return reject(`${referenced.words} 不属于这个${subjectLabel}`)
  }

  /** Judge each object the inputs reference: the first decision that is not accepted; accepted when all pass. */
  private async guardReferences(admitted: OntologyAdmittedParams, actor: OntologyActor | undefined, subjectRequest: OntologyQueryRequest, subjectType: OntologyAsset | undefined): Promise<OntologyDecision> {
    for (const referenced of admitted.resolved.objects) {
      const referenceRequest = this.openReferenceRequest(referenced, admitted.callerParams, actor, subjectRequest.trace)
      const guard = await this.guardReference(referenced, referenceRequest, subjectRequest, subjectType)
      if (guard.outcome !== 'accept') return guard
    }
    return accept()
  }

  /**
   * Take the caller's inputs through a query's entry: numbers replaced by
   * objects, then validated against the merged input table. `resolved.errors`
   * are the wrong inputs of both steps and `resolved.unresolved` why a number
   * was not replaced. `illegalReason` is the reason when some are wrong, the
   * missing ones listed in it too; empty otherwise.
   */
  private async admitCallerParams(entryIds: readonly string[], given: unknown, actor: OntologyActor | undefined, trace: OntologyRunTrace): Promise<OntologyAdmittedParams> {
    const resolved = await this.resolveReferences(entryIds, given, actor, trace)
    if (resolved.errors.length > 0 || resolved.unresolved !== '') {
      return { callerParams: new OntologyCallerParams(), resolved, illegalReason: ontologyParamErrorsReason(resolved.errors) }
    }
    const { callerParams, illegal, lacking } = this.checkCallerParams(entryIds, resolved.given)
    return {
      callerParams,
      resolved: new OntologyResolvedReferences(resolved.given, { objects: resolved.objects, errors: illegal }),
      illegalReason: illegal.length > 0 ? ontologyParamErrorsReason(illegal, lacking) : '',
    }
  }

  /**
   * Open a request: what is fetched and computed on it is fetched and computed once.
   * @param subjectId - the subject's number.
   * @param callerParams - the inputs {@link OntologyQueryRunner.checkCallerParams} validated.
   * @param actor - the current user; without one, a rule, a calculation, or a provider that needs it does not get this fact.
   * @param trace - records the lines walked and where the request stopped.
   * @returns the request. Reading, computing, and judging on it judge no guard rule: the entry calls `guardSubject` first.
   */
  openRequest(subjectId: string, callerParams: OntologyCallerParams, actor?: OntologyActor, trace?: OntologyRunTrace): OntologyQueryRequest {
    return new OntologyQueryRequest(this.engine, subjectId, callerParams, actor, trace)
  }

  /** The inputs this one entry still lacks, as paths. */
  private lackingParams(entryId: string, callerParams: OntologyCallerParams): string[] {
    const inputs = this.entryInputs.get(entryId)
    return inputs === undefined ? [] : lackingOntologyParams([inputs], callerParams)
  }

  /** The object type a rule or a calculation is on; none for any other asset, or when the object type is not registered. */
  private subjectTypeOf(entry: OntologyAsset | undefined): OntologyAsset | undefined {
    if (entry === undefined || (entry.declaration.kind !== 'rule' && entry.declaration.kind !== 'calculation')) return undefined
    return this.engine.registry.objectTypeOf(entry.declaration.on)
  }

  /**
   * Fetch one object.
   * @returns the read; `found` false with the reason when it was not fetched.
   */
  async readObject(objectTypeId: string, objectId: string, actor?: OntologyActor, traced: { trace?: OntologyRunTrace } = {}): Promise<OntologyObjectRead> {
    const trace = traced.trace ?? new OntologyRunTrace()
    const objectType = this.engine.registry.asset(objectTypeId)
    if (objectType === undefined || objectType.kind !== 'object') return new OntologyObjectRead({ objectTypeId, objectId, found: false, reason: `没有这个对象类型：${objectTypeId}` })
    const request = this.openRequest(objectId, new OntologyCallerParams(), actor, trace)
    const guard = await request.guardSubject(objectType)
    if (guard.outcome !== 'accept') return new OntologyObjectRead({ objectTypeId, objectId, found: false, reason: guard.reason, forbidden: guard.outcome === 'reject' })
    const fetched = await request.readObject(objectType)
    if (!fetched.found && !fetched.absent) trace.stop(fetched.stoppedAt || objectTypeId, { missed: true })
    return new OntologyObjectRead({ objectTypeId, objectId, found: fetched.found, value: fetched.value, reason: fetched.reason, absent: fetched.absent, evidence: fetched.evidence })
  }

  /**
   * Fetch one link of an object; `linkId` is written `objectId.linkName`.
   * @returns the read: `value` is the object at the other end, a list for one-to-many; `found` false with the reason when it was not fetched.
   */
  async readLink(linkId: string, subjectId: string, actor?: OntologyActor, traced: { trace?: OntologyRunTrace } = {}): Promise<OntologyLinkRead> {
    const trace = traced.trace ?? new OntologyRunTrace()
    const separator = linkId.lastIndexOf('.')
    const objectType = this.engine.registry.asset(linkId.slice(0, Math.max(separator, 0)))
    const hasLink = objectType?.declaration.kind === 'object' && Object.hasOwn(objectType.declaration.links, linkId.slice(separator + 1))
    if (objectType === undefined || !hasLink) return new OntologyLinkRead({ linkId, subjectId, found: false, reason: `没有这条关系：${linkId}` })
    const request = this.openRequest(subjectId, new OntologyCallerParams(), actor, trace)
    const guard = await request.guardSubject(objectType)
    if (guard.outcome !== 'accept') return new OntologyLinkRead({ linkId, subjectId, found: false, reason: guard.reason, forbidden: guard.outcome === 'reject' })
    const fetched = await request.readLink(linkId)
    const subject = await request.readObject(objectType)
    if (!fetched.found && !subject.absent) trace.stop(fetched.stoppedAt || linkId, { missed: true })
    return new OntologyLinkRead({ linkId, subjectId, found: fetched.found, value: fetched.value, reason: fetched.reason, absent: subject.absent, evidence: fetched.evidence })
  }

  /**
   * Find objects by the name a user says. Each candidate passes the guard
   * rules; one that does not pass or is unknown is dropped.
   * @returns the candidates, at most the configured limit. `supported` false: the provider has no `find`. `searched` false: the provider failed, or needs the current user and nobody knows who it is.
   */
  async findObjects(objectTypeId: string, text: string, actor?: OntologyActor, traced: { trace?: OntologyRunTrace } = {}): Promise<OntologyObjectSearch> {
    const trace = traced.trace ?? new OntologyRunTrace()
    const objectType = this.engine.registry.asset(objectTypeId)
    const provider = this.engine.providers.get(objectTypeId)
    if (objectType === undefined || provider === undefined) {
      return new OntologyObjectSearch({ objectTypeId, text, supported: false, reason: `没有这个对象类型，或者它没有数据源：${objectTypeId}` })
    }
    const finder = provider.objectFinder
    if (finder === undefined) return new OntologyObjectSearch({ objectTypeId, text, supported: false, reason: `${objectType.label || objectTypeId}不支持按名称找，要给编号` })
    const actorArguments = providerActorArguments(provider, ONTOLOGY_OBJECT_FINDER_NAME, actor)
    if (actorArguments === undefined) {
      trace.stop(provider.assetId, { missed: true })
      return new OntologyObjectSearch({ objectTypeId, text, searched: false, reason: ACTOR_UNKNOWN_REASON })
    }
    let found: unknown
    try {
      found = await trace.fetching(provider.assetId, objectTypeId, async () => finder(text, ...actorArguments))
    } catch (thrown) {
      this.engine.logger?.warn(`lyteboat ontology: provider ${provider.assetId} failed to find ${objectTypeId}: ${errorTypeName(thrown)} at ${ontologyRaiseSite(thrown)}`)
      return new OntologyObjectSearch({ objectTypeId, text, searched: false, reason: `数据源出错：${errorTypeName(thrown)}` })
    }
    trace.addRead(provider.assetId, 'serves', objectTypeId, { found: true })
    const candidates: unknown[] = []
    for (const candidate of Array.isArray(found) ? found : []) {
      const request = this.openRequest(objectIdOf(candidate) ?? '', new OntologyCallerParams(), actor, trace)
      request.takeFetchedSubject(objectType, candidate)
      if ((await request.guardSubject(objectType)).outcome === 'accept') candidates.push(candidate)
    }
    return new OntologyObjectSearch({ objectTypeId, text, candidates: candidates.slice(0, this.findLimit), truncated: candidates.length > this.findLimit })
  }

  /**
   * Compute one calculation on one object. With a required fact not fetched the function is not called, and the result is unknown.
   * @returns the result.
   */
  async compute(calculationId: string, subjectId: string, callerParams?: unknown, actor?: OntologyActor, traced: { trace?: OntologyRunTrace } = {}): Promise<OntologyComputeResult> {
    const trace = traced.trace ?? new OntologyRunTrace()
    const admitted = await this.admitCallerParams([calculationId], callerParams, actor, trace)
    const { resolved } = admitted
    if (resolved.errors.length > 0) return new OntologyComputeResult({ calculationId, subjectId, known: false, reason: admitted.illegalReason, paramErrors: resolved.errors })
    if (resolved.unresolved !== '') return new OntologyComputeResult({ calculationId, subjectId, known: false, reason: resolved.unresolved, referenceAbsent: resolved.absent !== '' })
    const request = this.openRequest(subjectId, admitted.callerParams, actor, trace)
    const subjectType = this.subjectTypeOf(this.engine.registry.asset(calculationId))
    let guard = subjectType === undefined ? accept() : await request.guardSubject(subjectType)
    if (guard.outcome === 'accept') guard = await this.guardReferences(admitted, actor, request, subjectType)
    if (guard.outcome !== 'accept') {
      return new OntologyComputeResult({ calculationId, subjectId, known: false, reason: guard.reason, missing: guard.missing, forbidden: guard.outcome === 'reject' })
    }
    const lacking = this.lackingParams(calculationId, admitted.callerParams)
    if (lacking.length > 0) {
      return new OntologyComputeResult({
        calculationId,
        subjectId,
        known: false,
        reason: ontologyParamErrorsReason([], lacking),
        missing: lacking,
        paramErrors: ontologyLackingParamErrors(lacking),
        paramsLacking: true,
      })
    }
    return request.compute(calculationId)
  }

  /**
   * Judge rules on one object, one by one; a fact several rules share is fetched once.
   * @returns one evaluation per rule, in the order given.
   */
  async evaluateRules(ruleIds: readonly string[], subjectId: string, callerParams?: unknown, actor?: OntologyActor, traced: { trace?: OntologyRunTrace } = {}): Promise<OntologyRuleEvaluation[]> {
    const trace = traced.trace ?? new OntologyRunTrace()
    const admitted = await this.admitCallerParams(ruleIds, callerParams, actor, trace)
    const { resolved } = admitted
    if (resolved.errors.length > 0 || resolved.unresolved !== '') {
      const notJudged = unknown(resolved.unresolved || admitted.illegalReason)
      return ruleIds.map(ruleId => new OntologyRuleEvaluation({ ruleId, subjectId, decision: notJudged, paramErrors: resolved.errors, referenceAbsent: resolved.absent !== '' }))
    }
    const request = this.openRequest(subjectId, admitted.callerParams, actor, trace)
    const evaluations: OntologyRuleEvaluation[] = []
    for (const ruleId of ruleIds) {
      const subjectType = this.subjectTypeOf(this.engine.registry.asset(ruleId))
      let guard = subjectType === undefined ? accept() : await request.guardSubject(subjectType)
      if (guard.outcome === 'accept') guard = await this.guardReferences(admitted, actor, request, subjectType)
      if (guard.outcome !== 'accept') {
        evaluations.push(new OntologyRuleEvaluation({ ruleId, subjectId, decision: guard, forbidden: guard.outcome === 'reject' }))
        continue
      }
      const lacking = this.lackingParams(ruleId, admitted.callerParams)
      if (lacking.length > 0) {
        const decision = unknown(ontologyParamErrorsReason([], lacking), { missing: lacking })
        evaluations.push(new OntologyRuleEvaluation({ ruleId, subjectId, decision, paramErrors: ontologyLackingParamErrors(lacking), paramsLacking: true }))
        continue
      }
      const evaluation = await request.evaluateRule(ruleId)
      if (evaluation.decision.outcome !== 'accept') trace.stop(evaluation.stoppedAt || ruleId, { missed: evaluation.decision.outcome === 'unknown' })
      evaluations.push(evaluation)
    }
    return evaluations
  }
}
