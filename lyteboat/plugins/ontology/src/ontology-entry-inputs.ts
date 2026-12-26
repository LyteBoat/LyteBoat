/**
 * An entry's merged input table: the entry's own inputs and those of the
 * calculations and rules it depends on. The catalog's "inputs" and the
 * validation at the entry share this one table. The caller's inputs are
 * validated once at the entry, and each upstream function receives the part
 * validated against its own schema.
 *
 * The Chinese texts are the reference implementation's
 * (`ontology_entry_inputs.py`), word for word: the model reads them in
 * `reason` and `param_errors`.
 * @module @lyteboat/ontology/ontology-entry-inputs
 */

import type { z } from 'zod'
import { bindOntologyFacts, ONTOLOGY_CALLER_PARAMS_NAME } from './ontology-fact-binding.ts'
import { describeOntologyFields, ontologyMisplacedObjectTypes, ontologyReferenceFields } from './ontology-field-details.ts'
import type { OntologyFieldDetail } from './ontology-field-details.ts'
import type { OntologyObjectType } from './ontology-declarations.ts'
import type { OntologyParamError } from './ontology-query-results.ts'
import type { OntologyAsset, OntologyRegistry } from './ontology-registry.ts'

const INPUT_GIVEN_LENGTH_LIMIT = 40
const UNKNOWN_INPUT = '没有这个输入'
const PARAM_NOT_GIVEN = '还没给'
const DATE_WORDS = '要填日期，写成 2026-01-31'
const DATETIME_WORDS = '要填日期时间，写成 2026-01-31T08:00:00'
const INTEGER_WORDS = '要填整数'
const LIST_WORDS = '要填列表'
const OBJECT_WORDS = '要填对象，键是字段名'
// zod's `expected` of an `invalid_type` issue to the short Chinese sentence. A type that is not listed keeps zod's message.
const TYPE_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  int: INTEGER_WORDS,
  bigint: INTEGER_WORDS,
  number: '要填数字',
  boolean: '要填 true 或 false',
  string: '要填字符串',
  array: LIST_WORDS,
  tuple: LIST_WORDS,
  set: LIST_WORDS,
  object: OBJECT_WORDS,
  record: OBJECT_WORDS,
  map: OBJECT_WORDS,
  date: DATETIME_WORDS,
}
const LIST_ORIGINS: readonly string[] = ['array', 'set', 'tuple']
const NUMBER_ORIGINS: readonly string[] = ['number', 'int', 'bigint']

/** One object reference field: the caller fills in a number, and the engine replaces it with an object of `objectType`. */
export interface OntologyInputReference {
  readonly objectType: OntologyAsset
  readonly many: boolean
}

/**
 * The merged input table of one entry. `fields`: for a rule or a calculation
 * its own params schema plus the upstream ones, same-named fields merged into
 * one; for an action its own fields. `models`: the params schemas the entry
 * and its upstream name, each validated in turn. `requiredModels`: those at
 * least one place cannot do without, lacking even when the caller gave none
 * of their fields. `takesUncheckedParams`: some place takes the params as
 * given, so an extra key cannot be told. `references`: the outermost object
 * reference fields. `conflicts` and `referenceIssues` are what the checks
 * report as E004.
 */
export interface OntologyEntryInputs {
  readonly fields: readonly OntologyFieldDetail[]
  readonly models: readonly z.ZodType[]
  readonly requiredModels: ReadonlySet<z.ZodType>
  readonly takesUncheckedParams: boolean
  readonly references: ReadonlyMap<string, OntologyInputReference>
  readonly conflicts: readonly string[]
  readonly referenceIssues: readonly string[]
}

/** One place upstream that takes the params: who, against which schema, and whether this place may go without. */
interface OntologyParamsUse {
  readonly ownerId: string
  readonly model: z.ZodType | undefined
  readonly optional: boolean
}

function* paramsUsesOf(registry: OntologyRegistry, asset: OntologyAsset, optional: boolean, seen: Set<string>): Generator<OntologyParamsUse> {
  if (seen.has(asset.assetId)) return
  seen.add(asset.assetId)
  const declaration = asset.declaration
  if (declaration.kind !== 'rule' && declaration.kind !== 'calculation' && declaration.kind !== 'action') return
  for (const requiredRule of declaration.requires) {
    const ruleAsset = registry.assetOf(requiredRule)
    if (ruleAsset !== undefined) yield* paramsUsesOf(registry, ruleAsset, optional, seen)
  }
  for (const source of bindOntologyFacts(registry, asset)) {
    if (source.kind === 'caller_params') {
      yield { ownerId: asset.assetId, model: source.paramsSchema, optional: optional || source.optional }
    } else if (source.kind === 'calculation') {
      const calculation = registry.asset(source.refId)
      if (calculation !== undefined) yield* paramsUsesOf(registry, calculation, optional || source.optional, seen)
    }
  }
}

function typeWords(detail: OntologyFieldDetail): string {
  return detail.many === true ? `${detail.type}（多个）` : detail.type
}

/** Two same-named fields as one: required when either is, the description and the choices of the one written first. */
function mergedField(merged: OntologyFieldDetail, detail: OntologyFieldDetail, required: boolean): OntologyFieldDetail {
  return { ...detail, ...merged, required: merged.required || required, description: merged.description || detail.description }
}

/**
 * The required inputs of an upstream params schema that the action's fields
 * can never supply, one sentence each. When upstream cannot do without the
 * schema, every missing required input counts. When it can, the action
 * touching none of the schema's fields means "not given"; touching some of
 * them leaves the required ones missing forever, and the execution would keep
 * asking the user for a field the action does not have.
 */
function* actionInputGaps(action: OntologyAsset, use: OntologyParamsUse, details: readonly OntologyFieldDetail[], actionFields: ReadonlyMap<string, OntologyFieldDetail>): Generator<string> {
  const covered = details.filter(detail => actionFields.has(detail.name)).map(detail => detail.name)
  for (const detail of details) {
    if (actionFields.has(detail.name) || !detail.required) continue
    const gap = `${use.ownerId} 要的输入 ${detail.name} 不在动作 ${action.assetId} 的字段里`
    if (!use.optional) yield gap
    else if (covered.length > 0) yield `${gap}，动作却有同一个模型的 ${covered.join('、')}：填了就一直缺 ${detail.name}`
  }
}

/**
 * The links of the subject that point at the object type `referenced`. An
 * internal object without a guard rule belongs with the subject: the
 * referenced one has to be among these links.
 * @param registry - the registry.
 * @param subjectType - the subject's object type, if any.
 * @param referenced - the referenced object type.
 * @returns the link names.
 */
export function ontologyInternalReferenceLinks(registry: OntologyRegistry, subjectType: OntologyAsset | undefined, referenced: OntologyAsset): string[] {
  if (subjectType === undefined || subjectType.declaration.kind !== 'object') return []
  return Object.keys(subjectType.declaration.links).filter(linkName => registry.linkTarget(subjectType, linkName) === referenced)
}

function entryReferencesOf(
  registry: OntologyRegistry,
  entry: OntologyAsset,
  referencedTypes: ReadonlyMap<string, { objectType: OntologyObjectType; many: boolean }>,
): { references: Map<string, OntologyInputReference>; issues: string[] } {
  const declaration = entry.declaration
  const hasSubject = declaration.kind === 'rule' || declaration.kind === 'calculation' || declaration.kind === 'action'
  const subjectType = hasSubject ? registry.objectTypeOf(declaration.on) : undefined
  const references = new Map<string, OntologyInputReference>()
  const issues: string[] = []
  for (const [name, { objectType, many }] of referencedTypes) {
    const referenced = registry.objectTypeOf(objectType)
    if (referenced === undefined || referenced.declaration.kind !== 'object') {
      issues.push(`输入 ${name} 引用的对象类型没有登记`)
      continue
    }
    references.set(name, { objectType: referenced, many })
    const cannotBeJudged = referenced.declaration.internal
      && registry.guardRulesOn(referenced).length === 0
      && ontologyInternalReferenceLinks(registry, subjectType, referenced).length === 0
    if (cannotBeJudged) issues.push(`输入 ${name} 引用的内部对象 ${referenced.assetId} 没有守卫规则，主对象上也没有指向它的关系，判不了当前用户能不能用它`)
  }
  return { references, issues }
}

/**
 * Compute the merged input table of a rule, a calculation, or an action.
 * @param registry - the registry the entry is in.
 * @param entry - the entry.
 * @returns the table.
 */
export function mergeOntologyEntryInputs(registry: OntologyRegistry, entry: OntologyAsset): OntologyEntryInputs {
  const uses = [...paramsUsesOf(registry, entry, false, new Set())]
  const actionFields = entry.declaration.kind === 'action' ? entry.declaration.fields : undefined
  const fields = new Map<string, OntologyFieldDetail>()
  const owners = new Map<string, string>()
  const conflicts: string[] = []
  const models = new Set<z.ZodType>()
  const referencedTypes = new Map<string, { objectType: OntologyObjectType; many: boolean }>()
  const misplaced = new Set<string>()
  if (actionFields !== undefined) {
    for (const detail of describeOntologyFields(actionFields, undefined, registry)) {
      fields.set(detail.name, detail)
      owners.set(detail.name, entry.assetId)
    }
    for (const [name, reference] of ontologyReferenceFields(actionFields)) referencedTypes.set(name, reference)
    for (const path of ontologyMisplacedObjectTypes(actionFields)) misplaced.add(path)
  }
  for (const use of uses) {
    if (use.model === undefined) continue
    models.add(use.model)
    for (const path of ontologyMisplacedObjectTypes(use.model)) misplaced.add(path)
    const details = describeOntologyFields(use.model, undefined, registry)
    if (actionFields !== undefined) conflicts.push(...actionInputGaps(entry, use, details, fields))
    else for (const [name, reference] of ontologyReferenceFields(use.model)) referencedTypes.set(name, reference)
    for (const detail of details) {
      const required = detail.required && !use.optional
      const merged = fields.get(detail.name)
      if (merged === undefined) {
        if (actionFields !== undefined) continue
        fields.set(detail.name, { ...detail, required })
        owners.set(detail.name, use.ownerId)
        continue
      }
      if (merged.type !== detail.type || merged.many !== detail.many) {
        conflicts.push(`输入 ${detail.name} 的类型不一致：${owners.get(detail.name) ?? ''} 写的是 ${typeWords(merged)}，${use.ownerId} 写的是 ${typeWords(detail)}`)
      }
      if (actionFields === undefined) fields.set(detail.name, mergedField(merged, detail, required))
    }
  }
  const { references, issues } = entryReferencesOf(registry, entry, referencedTypes)
  for (const name of misplaced) issues.push(`输入 ${name} 的类型里写了对象引用，这个位置认不成引用，函数拿到的是编号，不是对象`)
  return {
    fields: [...fields.values()],
    models: [...models],
    requiredModels: new Set(uses.flatMap(use => (use.model !== undefined && !use.optional ? [use.model] : []))),
    takesUncheckedParams: uses.some(use => use.model === undefined),
    references,
    conflicts: [...new Set(conflicts)],
    referenceIssues: issues,
  }
}

/**
 * The caller's inputs validated against one schema. `absent`: the caller gave
 * none of this schema's fields. `lacking`: the required fields that are
 * missing, as paths, those inside a list or a nested object too
 * (`lines.0.sku`). `errors`: the ones filled in wrong. When both are empty,
 * `value` is the validated value, each reference field holding its object.
 */
export interface OntologyModelParams {
  readonly value: unknown
  readonly absent: boolean
  readonly lacking: readonly string[]
  readonly errors: readonly OntologyParamError[]
}

function isRecord(given: unknown): given is Readonly<Record<string, unknown>> {
  return typeof given === 'object' && given !== null && !Array.isArray(given)
}

function referencedIdOf(resolved: unknown): unknown {
  return isRecord(resolved) && typeof resolved['id'] === 'string' ? resolved['id'] : resolved
}

/**
 * What the caller gave: for a query the object the tool was filled in with,
 * for an execution the action's validated fields, `undefined` when nothing.
 * A reference field may already hold the object the engine fetched for its
 * number; the schema then validates the number and the function receives the
 * object. A schema's result is remembered, so one schema validates once.
 */
export class OntologyCallerParams {
  private readonly checkedByModel = new Map<z.ZodType, OntologyModelParams>()

  constructor(readonly given: unknown = undefined) {}

  /**
   * Validate against `model`, taking only the inputs this schema knows.
   * @param model - a zod object.
   * @returns the validation's result.
   */
  ofModel(model: z.ZodType): OntologyModelParams {
    let checked = this.checkedByModel.get(model)
    if (checked === undefined) {
      checked = this.check(model)
      this.checkedByModel.set(model, checked)
    }
    return checked
  }

  private check(model: z.ZodType): OntologyModelParams {
    const fields = describeOntologyFields(model)
    if (this.given !== undefined && this.given !== null && !isRecord(this.given)) {
      const { lacking, errors } = ontologyParamErrorsOf(model, this.given, fields)
      return { value: undefined, absent: false, lacking, errors }
    }
    const names = new Set(fields.map(field => field.name))
    // An optional field of an action that was not filled in is `undefined`; handed on, it would read as "filled in with nothing".
    const givenEntries = Object.entries(this.given ?? {}).filter(([key, givenValue]) => names.has(key) && givenValue !== undefined)
    const absent = givenEntries.length === 0
    const resolved = new Map<string, unknown>()
    const numbered: Record<string, unknown> = Object.fromEntries(givenEntries)
    for (const [name, reference] of ontologyReferenceFields(model)) {
      const givenReference = numbered[name]
      const holdsObjects = reference.many && Array.isArray(givenReference) ? givenReference.some(isRecord) : isRecord(givenReference)
      if (!holdsObjects) continue
      resolved.set(name, givenReference)
      numbered[name] = Array.isArray(givenReference) ? givenReference.map(referencedIdOf) : referencedIdOf(givenReference)
    }
    const parsed = model.safeParse(numbered)
    if (!parsed.success) return { value: undefined, absent, ...ontologyParamErrors(parsed.error, fields, numbered) }
    const value: unknown = isRecord(parsed.data) && resolved.size > 0 ? { ...parsed.data, ...Object.fromEntries(resolved) } : parsed.data
    return { value, absent, lacking: [], errors: [] }
  }
}

function ontologyParamErrorsOf(model: z.ZodType, given: unknown, fields: readonly OntologyFieldDetail[]): { lacking: string[]; errors: OntologyParamError[] } {
  const parsed = model.safeParse(given)
  return parsed.success ? { lacking: [], errors: [] } : ontologyParamErrors(parsed.error, fields, given)
}

function unknownInputMessage(names: readonly string[]): string {
  if (names.length === 0) return `${UNKNOWN_INPUT}，这个入口不用填 ${ONTOLOGY_CALLER_PARAMS_NAME}`
  return `${UNKNOWN_INPUT}，能填的有：${[...new Set(names)].join('、')}`
}

function addParamError(errors: OntologyParamError[], name: string, message: string): void {
  if (!errors.some(known => known.name === name && known.message === message)) errors.push({ name, message })
}

/**
 * Validate once at the entry: the inputs the caller filled in wrong. An extra
 * key the table does not have is wrong too; when some place takes the params
 * as given an extra key cannot be told, and this is not checked. Missing
 * inputs are not reported here: they are asked of the user, see
 * {@link lackingOntologyParams}.
 * @param inputs - the merged input tables of the entries.
 * @param callerParams - what the caller gave.
 * @returns the errors, empty when there are none.
 */
export function illegalOntologyParams(inputs: readonly OntologyEntryInputs[], callerParams: OntologyCallerParams): OntologyParamError[] {
  const errors: OntologyParamError[] = []
  const given = callerParams.given
  if (isRecord(given) && !inputs.some(entryInputs => entryInputs.takesUncheckedParams)) {
    const names = inputs.flatMap(entryInputs => entryInputs.fields.map(field => field.name))
    for (const key of Object.keys(given)) {
      if (!names.includes(key)) addParamError(errors, key, unknownInputMessage(names))
    }
  }
  for (const entryInputs of inputs) {
    for (const model of entryInputs.models) {
      for (const paramError of callerParams.ofModel(model).errors) addParamError(errors, paramError.name, paramError.message)
    }
  }
  return errors
}

/**
 * The required inputs the caller is missing, as paths, at whatever depth.
 * Schema by schema: one of which the caller gave no field, and which no place
 * cannot do without, does not count, and the place that takes it uses its
 * default. One given in part counts: a default does not stand in for it.
 * @param inputs - the merged input tables of the entries.
 * @param callerParams - what the caller gave.
 * @returns the paths, empty when nothing is missing.
 */
export function lackingOntologyParams(inputs: readonly OntologyEntryInputs[], callerParams: OntologyCallerParams): string[] {
  const lacking = new Set<string>()
  for (const entryInputs of inputs) {
    for (const model of entryInputs.models) {
      const checked = callerParams.ofModel(model)
      if (!checked.absent || entryInputs.requiredModels.has(model)) for (const path of checked.lacking) lacking.add(path)
    }
  }
  return [...lacking]
}

/**
 * Write each missing input as "not given yet", for a result's `param_errors`.
 * @param lacking - the missing paths.
 * @returns one error per path.
 */
export function ontologyLackingParamErrors(lacking: readonly string[]): OntologyParamError[] {
  return lacking.map(name => ({ name, message: PARAM_NOT_GIVEN }))
}

/**
 * Write the inputs that failed validation as one reason, naming each: the wrong ones first, the missing ones after.
 * @param errors - the inputs filled in wrong.
 * @param lacking - the missing paths.
 * @returns the sentence, empty when both are empty.
 */
export function ontologyParamErrorsReason(errors: readonly OntologyParamError[], lacking: readonly string[] = []): string {
  const reasons: string[] = []
  if (errors.length > 0) reasons.push(`${ONTOLOGY_CALLER_PARAMS_NAME} 不合法：${errors.map(paramError => `${paramError.name} ${paramError.message}`).join('；')}`)
  if (lacking.length > 0) reasons.push(`还缺参数：${lacking.join('、')}`)
  return reasons.join('。')
}

function givenAt(given: unknown, path: readonly PropertyKey[]): unknown {
  let current = given
  for (const part of path) {
    if (Array.isArray(current) && typeof part === 'number') current = current[part]
    else if (isRecord(current) && typeof part === 'string') current = current[part]
    else return undefined
  }
  return current
}

/** The field at an issue's path: down the field list by name, skipping indexes; none when not found. */
function fieldAt(fields: readonly OntologyFieldDetail[], path: readonly PropertyKey[]): OntologyFieldDetail | undefined {
  let found: OntologyFieldDetail | undefined
  let level = fields
  for (const name of path) {
    if (typeof name !== 'string') continue
    found = level.find(field => field.name === name)
    if (found === undefined) return undefined
    level = found.fields ?? []
  }
  return found
}

function choicesWords(choices: readonly unknown[]): string {
  const words = choices.map(String)
  const last = words.pop() ?? ''
  return words.length > 0 ? `${words.join('、')} 或 ${last}` : last
}

/** The given value in brackets, a short scalar only: long text and containers are not copied. */
function givenNote(given: unknown): string {
  if (typeof given !== 'string' && typeof given !== 'number') return ''
  const text = String(given)
  return text.length > INPUT_GIVEN_LENGTH_LIMIT ? '' : `（给的是 ${text}）`
}

function sizeErrorMessage(issue: z.core.$ZodIssueTooSmall | z.core.$ZodIssueTooBig): string {
  const isFloor = issue.code === 'too_small'
  const bound = String(isFloor ? issue.minimum : issue.maximum)
  if (NUMBER_ORIGINS.includes(issue.origin)) {
    if (isFloor) return issue.inclusive === false ? `要大于 ${bound}` : `不能小于 ${bound}`
    return issue.inclusive === false ? `要小于 ${bound}` : `不能大于 ${bound}`
  }
  if (issue.origin === 'string') return `${isFloor ? '至少' : '最多'} ${bound} 个字`
  return LIST_ORIGINS.includes(issue.origin) ? `${isFloor ? '至少' : '最多'} ${bound} 项` : issue.message
}

function isListIssue(issue: z.core.$ZodIssue): boolean {
  if (issue.code === 'invalid_type') return LIST_ORIGINS.includes(issue.expected)
  return (issue.code === 'too_small' || issue.code === 'too_big') && LIST_ORIGINS.includes(issue.origin)
}

function paramErrorMessage(issue: z.core.$ZodIssue, field: OntologyFieldDetail | undefined, given: unknown): string {
  if (field?.reference !== undefined && !isListIssue(issue)) return `要填${field.reference.id_label}`
  const choices = field?.choices ?? []
  switch (issue.code) {
    case 'invalid_type':
      if (issue.expected === 'int' && typeof given === 'number') return `${INTEGER_WORDS}，不带小数`
      // zod reports a string given for `z.int()` as a wrong number; the field says it is an integer.
      if (issue.expected === 'number' && field?.type === 'integer') return INTEGER_WORDS
      return TYPE_ERROR_MESSAGES[issue.expected] ?? issue.message
    case 'too_small':
    case 'too_big':
      return sizeErrorMessage(issue)
    case 'invalid_format':
      if (issue.format === 'date') return DATE_WORDS
      return issue.format === 'datetime' ? DATETIME_WORDS : '格式不对'
    case 'invalid_value':
      return `只能是 ${choicesWords(choices.length > 0 ? choices : issue.values)}`
    case 'invalid_union':
      return choices.length > 0 ? `只能是 ${choicesWords(choices)}` : issue.message
    default:
      // A `refine` message is the domain's own sentence; every other issue keeps zod's.
      return issue.message
  }
}

/**
 * Sort a zod validation error into two kinds: required fields that are
 * missing, and inputs filled in wrong. Missing means nothing was given at the
 * issue's path, at whatever depth: one incomplete item of a list is missing
 * `lines.0.sku`. Every other issue is a wrong input, its reason a short
 * Chinese sentence, a wrong choice with the choices listed, and the given
 * value appended; an issue this does not know keeps zod's message.
 * @param invalid - the zod error.
 * @param fields - the field details of the schema that was validated against.
 * @param given - the value that was validated: an issue's path is looked up in it.
 * @returns the missing paths and the errors, each once.
 */
export function ontologyParamErrors(invalid: z.core.$ZodError, fields: readonly OntologyFieldDetail[], given: unknown): { lacking: string[]; errors: OntologyParamError[] } {
  const lacking = new Set<string>()
  const errors: OntologyParamError[] = []
  for (const issue of invalid.issues) {
    const name = issue.path.map(String).join('.') || ONTOLOGY_CALLER_PARAMS_NAME
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        const message = issue.path.length === 0 ? unknownInputMessage(fields.map(field => field.name)) : UNKNOWN_INPUT + givenNote(givenAt(given, [...issue.path, key]))
        addParamError(errors, [...issue.path, key].map(String).join('.'), message)
      }
      continue
    }
    const givenValue = givenAt(given, issue.path)
    if (givenValue === undefined && issue.path.length > 0) {
      lacking.add(name)
      continue
    }
    addParamError(errors, name, paramErrorMessage(issue, fieldAt(fields, issue.path), givenValue) + givenNote(givenValue))
  }
  return { lacking: [...lacking], errors }
}
