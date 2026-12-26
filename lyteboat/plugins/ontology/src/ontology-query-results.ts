/**
 * What the query runner hands back: the object it read, the value it computed,
 * the rule's conclusion, each with its evidence. `toDict()` is the result as
 * the model reads it: the keys are the reference implementation's snake_case
 * names (`ontology_query_results.py`), in its order, so the JSON a tool returns
 * is the same text.
 * @module @lyteboat/ontology/ontology-query-results
 */

import { createHash } from 'node:crypto'
import type { JsonValue } from '@lyteboat/contracts'
import type { OntologyDecision } from './ontology-decision.ts'

/** A plain JSON object, as `toDict()` returns it. */
export type OntologyPlainObject = { [key: string]: JsonValue }

function isPlainRecord(value: object): value is Readonly<Record<string, unknown>> {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === null || prototype === Object.prototype
}

/**
 * Turn objects, containers, dates, and anything JSON has no word for into plain values.
 * @param value - a fact, a field, or a whole result.
 * @returns the JSON value: a `Date` as ISO 8601, a `Map` as an object, a `Set` as a sorted list, `undefined` as `null`, and a value of any other class as its own fields.
 */
export function ontologyPlainValue(value: unknown): JsonValue {
  if (value === null || value === undefined) return null
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return value
  if (typeof value !== 'object') return String(value)
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(ontologyPlainValue)
  if (value instanceof Set) {
    // A set's order is the insertion order: unsorted, the same facts would digest differently.
    return [...value].map(ontologyPlainValue).sort((left, right) => (canonicalJson(left) < canonicalJson(right) ? -1 : 1))
  }
  const entries: Iterable<[unknown, unknown]> = value instanceof Map ? value.entries() : Object.entries(value)
  const plain: OntologyPlainObject = {}
  for (const [key, item] of entries) plain[String(key)] = ontologyPlainValue(item)
  // An object of a class with no fields of its own (a decimal, say) is written as its text, so the result still serializes.
  return !isPlainRecord(value) && !(value instanceof Map) && Object.keys(plain).length === 0 ? String(value) : plain
}

/** The reference implementation's `json.dumps(sort_keys=True, ensure_ascii=False)`: sorted keys, `", "` and `": "`. */
function canonicalJson(plainValue: JsonValue): string {
  if (plainValue === null || typeof plainValue !== 'object') return JSON.stringify(plainValue)
  if (Array.isArray(plainValue)) return `[${plainValue.map(canonicalJson).join(', ')}]`
  const members = Object.keys(plainValue).sort().map(key => `${JSON.stringify(key)}: ${canonicalJson(plainValue[key] ?? null)}`)
  return `{${members.join(', ')}}`
}

/**
 * The digest of a fact's value: the same value digests the same, whenever and wherever it was fetched.
 * @param value - the value.
 * @returns sixteen hex characters.
 */
export function ontologyValueDigest(value: unknown): string {
  return createHash('sha256').update(canonicalJson(ontologyPlainValue(value)), 'utf8').digest('hex').slice(0, 16)
}

/** One input of the caller that failed validation: which input, and what is wrong. */
export interface OntologyParamError {
  readonly name: string
  readonly message: string
}

/**
 * The record of fetching one fact: from which source, when, whether it was
 * fetched, and the value's digest. `source` is the asset id of the data
 * provider or the business dictionary entry, empty when the object type has
 * no provider. `valueDigest` tells whether two fetches saw the same value,
 * and is empty when nothing was fetched.
 */
export class OntologyFactEvidence {
  readonly fact: string
  readonly source: string
  readonly observedAt: Date
  readonly found: boolean
  readonly reason: string
  readonly valueDigest: string

  constructor(evidence: { fact: string; source: string; observedAt: Date; found: boolean; reason?: string; valueDigest?: string }) {
    this.fact = evidence.fact
    this.source = evidence.source
    this.observedAt = evidence.observedAt
    this.found = evidence.found
    this.reason = evidence.reason ?? ''
    this.valueDigest = evidence.valueDigest ?? ''
  }

  /** @returns the evidence as the model reads it, the time as ISO 8601. */
  toDict(): OntologyPlainObject {
    return {
      fact: this.fact,
      source: this.source,
      observed_at: this.observedAt.toISOString(),
      found: this.found,
      reason: this.reason,
      value_digest: this.valueDigest,
    }
  }
}

function evidenceDicts(evidence: readonly OntologyFactEvidence[]): JsonValue[] {
  return evidence.map(item => item.toDict())
}

function paramErrorDicts(paramErrors: readonly OntologyParamError[]): JsonValue[] {
  return paramErrors.map(paramError => ({ name: paramError.name, message: paramError.message }))
}

/**
 * Reading one object. `found` false: `reason` says why. `absent`: the
 * provider said there is no such object; not found and not absent means
 * nobody knows. `forbidden`: a guard rule did not pass, and `reason` is the
 * rule's.
 */
export class OntologyObjectRead {
  readonly objectTypeId: string
  readonly objectId: string
  readonly found: boolean
  readonly value: unknown
  readonly reason: string
  readonly absent: boolean
  readonly evidence: readonly OntologyFactEvidence[]
  readonly forbidden: boolean

  constructor(read: {
    objectTypeId: string
    objectId: string
    found: boolean
    value?: unknown
    reason?: string
    absent?: boolean
    evidence?: readonly OntologyFactEvidence[]
    forbidden?: boolean
  }) {
    this.objectTypeId = read.objectTypeId
    this.objectId = read.objectId
    this.found = read.found
    this.value = read.value ?? null
    this.reason = read.reason ?? ''
    this.absent = read.absent ?? false
    this.evidence = read.evidence ?? []
    this.forbidden = read.forbidden ?? false
  }

  /** @returns the read as the model reads it. */
  toDict(): OntologyPlainObject {
    return {
      object_type_id: this.objectTypeId,
      object_id: this.objectId,
      found: this.found,
      value: ontologyPlainValue(this.value),
      reason: this.reason,
      absent: this.absent,
      evidence: evidenceDicts(this.evidence),
      forbidden: this.forbidden,
    }
  }
}

/**
 * Reading one link: `value` is the object at the other end, a list for
 * one-to-many. `absent`: the provider said there is no such subject.
 * `forbidden`: a guard rule of the subject did not pass.
 */
export class OntologyLinkRead {
  readonly linkId: string
  readonly subjectId: string
  readonly found: boolean
  readonly value: unknown
  readonly reason: string
  readonly absent: boolean
  readonly evidence: readonly OntologyFactEvidence[]
  readonly forbidden: boolean

  constructor(read: {
    linkId: string
    subjectId: string
    found: boolean
    value?: unknown
    reason?: string
    absent?: boolean
    evidence?: readonly OntologyFactEvidence[]
    forbidden?: boolean
  }) {
    this.linkId = read.linkId
    this.subjectId = read.subjectId
    this.found = read.found
    this.value = read.value ?? null
    this.reason = read.reason ?? ''
    this.absent = read.absent ?? false
    this.evidence = read.evidence ?? []
    this.forbidden = read.forbidden ?? false
  }

  /** @returns the read as the model reads it. */
  toDict(): OntologyPlainObject {
    return {
      link_id: this.linkId,
      subject_id: this.subjectId,
      found: this.found,
      value: ontologyPlainValue(this.value),
      reason: this.reason,
      absent: this.absent,
      evidence: evidenceDicts(this.evidence),
      forbidden: this.forbidden,
    }
  }
}

/**
 * Finding objects by name: `candidates` are the objects found, without those
 * a guard rule did not pass. `supported` false: the provider has no `find`.
 * `searched` false: the search did not happen, and `reason` says why.
 * `truncated`: more were found than are given.
 */
export class OntologyObjectSearch {
  readonly objectTypeId: string
  readonly text: string
  readonly supported: boolean
  readonly searched: boolean
  readonly candidates: readonly unknown[]
  readonly truncated: boolean
  readonly reason: string

  constructor(search: {
    objectTypeId: string
    text: string
    supported?: boolean
    searched?: boolean
    candidates?: readonly unknown[]
    truncated?: boolean
    reason?: string
  }) {
    this.objectTypeId = search.objectTypeId
    this.text = search.text
    this.supported = search.supported ?? true
    this.searched = search.searched ?? true
    this.candidates = search.candidates ?? []
    this.truncated = search.truncated ?? false
    this.reason = search.reason ?? ''
  }
}

/**
 * Computing one calculation. `known` false: there is no value. `missing`
 * lists the facts missing at the bottom: when a calculation it reads was not
 * computed, they are that calculation's. `forbidden`: a guard rule did not
 * pass and nothing was computed. `paramErrors` not empty: the caller's inputs
 * failed validation and nothing was computed; `paramsLacking` false means
 * they were wrong, true means some are missing and `missing` lists their
 * paths. `referenceAbsent`: an object the inputs reference by number does not
 * exist, as its provider said.
 */
export class OntologyComputeResult {
  readonly calculationId: string
  readonly subjectId: string
  readonly known: boolean
  readonly value: unknown
  readonly reason: string
  readonly missing: readonly string[]
  readonly evidence: readonly OntologyFactEvidence[]
  readonly forbidden: boolean
  readonly paramErrors: readonly OntologyParamError[]
  readonly referenceAbsent: boolean
  readonly paramsLacking: boolean

  constructor(computed: {
    calculationId: string
    subjectId: string
    known: boolean
    value?: unknown
    reason?: string
    missing?: readonly string[]
    evidence?: readonly OntologyFactEvidence[]
    forbidden?: boolean
    paramErrors?: readonly OntologyParamError[]
    referenceAbsent?: boolean
    paramsLacking?: boolean
  }) {
    this.calculationId = computed.calculationId
    this.subjectId = computed.subjectId
    this.known = computed.known
    this.value = computed.value ?? null
    this.reason = computed.reason ?? ''
    this.missing = computed.missing ?? []
    this.evidence = computed.evidence ?? []
    this.forbidden = computed.forbidden ?? false
    this.paramErrors = computed.paramErrors ?? []
    this.referenceAbsent = computed.referenceAbsent ?? false
    this.paramsLacking = computed.paramsLacking ?? false
  }

  /** @returns the result as the model reads it. */
  toDict(): OntologyPlainObject {
    return {
      calculation_id: this.calculationId,
      subject_id: this.subjectId,
      known: this.known,
      value: ontologyPlainValue(this.value),
      reason: this.reason,
      missing: [...this.missing],
      evidence: evidenceDicts(this.evidence),
      forbidden: this.forbidden,
      param_errors: paramErrorDicts(this.paramErrors),
      reference_absent: this.referenceAbsent,
      params_lacking: this.paramsLacking,
    }
  }
}

/**
 * Judging one rule: the three-valued conclusion and the evidence it was
 * judged on. `forbidden`: a guard rule did not pass, the rule was not judged,
 * and `decision` is the guard rule's. `paramErrors`, `paramsLacking`, and
 * `referenceAbsent` read as on {@link OntologyComputeResult}; the conclusion
 * is then unknown. `decidedBy` is the rule that drew the conclusion (the
 * upstream one when a required rule did not pass). `stoppedAt` is the
 * definition it stopped at: the deciding rule when rejected, the provider or
 * the calculation that gave nothing when unknown. The model sees neither.
 */
export class OntologyRuleEvaluation {
  readonly ruleId: string
  readonly subjectId: string
  readonly decision: OntologyDecision
  readonly evidence: readonly OntologyFactEvidence[]
  readonly forbidden: boolean
  readonly paramErrors: readonly OntologyParamError[]
  readonly referenceAbsent: boolean
  readonly paramsLacking: boolean
  readonly decidedBy: string
  readonly stoppedAt: string

  constructor(evaluation: {
    ruleId: string
    subjectId: string
    decision: OntologyDecision
    evidence?: readonly OntologyFactEvidence[]
    forbidden?: boolean
    paramErrors?: readonly OntologyParamError[]
    referenceAbsent?: boolean
    paramsLacking?: boolean
    decidedBy?: string
    stoppedAt?: string
  }) {
    this.ruleId = evaluation.ruleId
    this.subjectId = evaluation.subjectId
    this.decision = evaluation.decision
    this.evidence = evaluation.evidence ?? []
    this.forbidden = evaluation.forbidden ?? false
    this.paramErrors = evaluation.paramErrors ?? []
    this.referenceAbsent = evaluation.referenceAbsent ?? false
    this.paramsLacking = evaluation.paramsLacking ?? false
    this.decidedBy = evaluation.decidedBy ?? ''
    this.stoppedAt = evaluation.stoppedAt ?? ''
  }

  /** @returns the evaluation as the model reads it, the conclusion flattened into `outcome`, `reason`, `notice`, and `missing`. */
  toDict(): OntologyPlainObject {
    return {
      rule_id: this.ruleId,
      subject_id: this.subjectId,
      outcome: this.decision.outcome,
      reason: this.decision.reason,
      notice: this.decision.notice,
      missing: [...this.decision.missing],
      evidence: evidenceDicts(this.evidence),
      forbidden: this.forbidden,
      param_errors: paramErrorDicts(this.paramErrors),
      reference_absent: this.referenceAbsent,
      params_lacking: this.paramsLacking,
    }
  }
}
