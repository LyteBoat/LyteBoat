/**
 * Field details: the fields of a zod object written as name, type, required,
 * description, and choices, with a nested object's fields expanded the same
 * way. A field declared with `ontologyRef` is an object reference: the caller
 * fills in the object's number and the engine replaces it with the object.
 *
 * The keys of a detail are the reference implementation's
 * (`ontology_field_details.py`), which the catalog and the graph read. `type`
 * is written in this side's words (`string`, `integer`, `number`, `boolean`,
 * `date`, `datetime`, `object`), and a nested object has no class name, so its
 * type is `object`.
 * @module @lyteboat/ontology/ontology-field-details
 */

import { z } from 'zod'
import type { JsonValue } from '@lyteboat/contracts'
import { ontologyDeclarationOf, ontologyReferencedObjectType } from './ontology-declarations.ts'
import type { OntologyObjectType } from './ontology-declarations.ts'
import type { OntologyRegistry } from './ontology-registry.ts'

/** How many levels of nested objects a field list expands. */
export const ONTOLOGY_FIELD_NESTING_DEPTH = 2

/**
 * One field. `choices`: the field takes only these values, and `type` is the
 * values' type. `many`: the field is a list, and `type` is the element's.
 * `reference`: the field references an object by number; `object` is the
 * object type's export name and `id_label` what the caller's number is called.
 * `fields`: the field's value is another object, listed the same way.
 */
export type OntologyFieldDetail = {
  name: string
  type: string
  required: boolean
  description: string
  choices?: JsonValue[]
  many?: true
  reference?: { object: string; id_label: string }
  fields?: OntologyFieldDetail[]
}

type ZodSchema = z.core.$ZodType
type ZodObjectShape = Readonly<Record<string, ZodSchema>>

/** How one field's type is written: its short type, its choices, whether it is a list, and the nested object or the referenced object type behind it. */
interface OntologyFieldType {
  readonly text: string
  readonly choices: readonly JsonValue[]
  readonly many: boolean
  readonly objectShape?: ZodObjectShape
  readonly reference?: OntologyObjectType
}

function plainFieldType(text: string): OntologyFieldType {
  return { text, choices: [], many: false }
}

function zodDefOf(schema: ZodSchema): z.core.$ZodTypes['_zod']['def'] {
  // zod documents this narrowing: every first-party schema is one of $ZodTypes, told apart by `def.type`.
  return (schema as z.core.$ZodTypes)._zod.def
}

function referencedObjectTypeOf(schema: ZodSchema): OntologyObjectType | undefined {
  // The reference mark is keyed by the schema's identity, whichever zod interface the caller holds it under.
  return ontologyReferencedObjectType(schema as z.ZodType)
}

/** Peel the wrappers that say nothing about the value's type; `required` turns false when one of them supplies the value. */
function unwrapZodField(schema: ZodSchema): { inner: ZodSchema; required: boolean } {
  let inner = schema
  let required = true
  for (;;) {
    if (referencedObjectTypeOf(inner) !== undefined) return { inner, required }
    const def = zodDefOf(inner)
    switch (def.type) {
      case 'optional':
      case 'default':
      case 'prefault':
      case 'catch':
        required = false
        inner = def.innerType
        break
      case 'nullable':
      case 'readonly':
      case 'nonoptional':
        inner = def.innerType
        break
      case 'lazy':
        inner = def.getter()
        break
      case 'pipe':
        inner = def.in
        break
      default:
        return { inner, required }
    }
  }
}

function shapeOfZodObject(schema: ZodSchema): ZodObjectShape | undefined {
  const { inner } = unwrapZodField(schema)
  if (referencedObjectTypeOf(inner) !== undefined) return undefined
  const def = zodDefOf(inner)
  return def.type === 'object' ? def.shape : undefined
}

/**
 * Whether a schema lists fields.
 * @param schema - a zod schema.
 * @returns true for a zod object, wrapped or not.
 */
export function isOntologyFieldsModel(schema: ZodSchema): boolean {
  return shapeOfZodObject(schema) !== undefined
}

function requiredShapeOf(schema: ZodSchema): ZodObjectShape {
  const shape = shapeOfZodObject(schema)
  if (shape === undefined) throw new TypeError(`字段清单要一个 zod 对象，给的是 ${zodDefOf(unwrapZodField(schema).inner).type}`)
  return shape
}

function descriptionOf(schema: ZodSchema): string {
  // `.describe()` on a wrapper stays on the wrapper, so the outermost description wins.
  for (let current: ZodSchema | undefined = schema; current !== undefined; current = innerSchemaOf(current)) {
    const description = z.globalRegistry.get(current)?.description
    if (description !== undefined) return description
  }
  return ''
}

function innerSchemaOf(schema: ZodSchema): ZodSchema | undefined {
  const def = zodDefOf(schema)
  switch (def.type) {
    case 'optional':
    case 'default':
    case 'prefault':
    case 'catch':
    case 'nullable':
    case 'readonly':
    case 'nonoptional':
      return def.innerType
    default:
      return undefined
  }
}

function choiceTypeName(choice: JsonValue): string {
  if (typeof choice === 'number') return Number.isInteger(choice) ? 'integer' : 'number'
  return typeof choice === 'boolean' ? 'boolean' : 'string'
}

function choicesFieldType(values: readonly unknown[]): OntologyFieldType {
  const choices: JsonValue[] = []
  for (const value of values) {
    // An empty string means "not filled in"; it is not a choice.
    if (value === '') continue
    choices.push(typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : String(value))
  }
  const typeNames = [...new Set(choices.map(choiceTypeName))]
  return { text: typeNames.join(' | ') || 'string', choices, many: false }
}

const INTEGER_NUMBER_FORMATS: readonly string[] = ['safeint', 'int32', 'uint32']

function isIntegerSchema(schema: ZodSchema): boolean {
  const formats: string[] = []
  if (schema instanceof z.core.$ZodNumberFormat) formats.push(schema._zod.def.format)
  for (const check of zodDefOf(schema).checks ?? []) {
    if (check instanceof z.core.$ZodCheckNumberFormat) formats.push(check._zod.def.format)
  }
  return formats.some(format => INTEGER_NUMBER_FORMATS.includes(format))
}

function stringFieldType(schema: ZodSchema): OntologyFieldType {
  if (schema instanceof z.core.$ZodISODate) return plainFieldType('date')
  return plainFieldType(schema instanceof z.core.$ZodISODateTime ? 'datetime' : 'string')
}

function unionFieldType(options: readonly ZodSchema[]): OntologyFieldType {
  const candidates = options.filter(option => !['null', 'undefined', 'void'].includes(zodDefOf(option).type)).map(fieldTypeOf)
  const [only] = candidates
  if (only !== undefined && candidates.length === 1) return only
  if (candidates.length > 0 && candidates.every(candidate => candidate.choices.length > 0 && !candidate.many)) {
    return choicesFieldType(candidates.flatMap(candidate => candidate.choices))
  }
  return plainFieldType(candidates.map(candidate => candidate.text).join(' | '))
}

function fieldTypeOf(schema: ZodSchema): OntologyFieldType {
  const { inner } = unwrapZodField(schema)
  const reference = referencedObjectTypeOf(inner)
  if (reference !== undefined) return { text: '', choices: [], many: false, reference }
  const def = zodDefOf(inner)
  switch (def.type) {
    case 'string':
      return stringFieldType(inner)
    case 'number':
      return plainFieldType(isIntegerSchema(inner) ? 'integer' : 'number')
    case 'bigint':
      return plainFieldType('integer')
    case 'boolean':
      return plainFieldType('boolean')
    case 'date':
      return plainFieldType('datetime')
    case 'enum':
      return choicesFieldType(Object.values(def.entries))
    case 'literal':
      return choicesFieldType(def.values)
    case 'union':
      return unionFieldType(def.options)
    case 'array':
    case 'set': {
      const element = fieldTypeOf(def.type === 'array' ? def.element : def.valueType)
      // A list of lists is not expanded.
      return element.many ? plainFieldType('array') : { ...element, many: true }
    }
    case 'object':
      return { text: 'object', choices: [], many: false, objectShape: def.shape }
    case 'record':
    case 'map':
      return plainFieldType('object')
    case 'tuple':
      return plainFieldType('array')
    default:
      // Every other zod type is written by its own name (`any`, `unknown`, `custom`, …).
      return plainFieldType(def.type)
  }
}

function fieldDetailsOfShape(shape: ZodObjectShape, depth: number, registry: OntologyRegistry | undefined): OntologyFieldDetail[] {
  return Object.entries(shape).map(([name, fieldSchema]) => {
    const fieldType = fieldTypeOf(fieldSchema)
    const detail: OntologyFieldDetail = {
      name,
      type: fieldType.reference === undefined ? fieldType.text : referenceObjectName(fieldType.reference, registry),
      required: unwrapZodField(fieldSchema).required,
      description: descriptionOf(fieldSchema),
    }
    if (fieldType.choices.length > 0) detail.choices = [...fieldType.choices]
    if (fieldType.many) detail.many = true
    if (fieldType.reference !== undefined) detail.reference = { object: detail.type, id_label: ontologyReferenceIdWords(fieldType.reference) }
    if (fieldType.objectShape !== undefined && depth > 0) detail.fields = fieldDetailsOfShape(fieldType.objectShape, depth - 1, registry)
    return detail
  })
}

function referenceObjectName(objectType: OntologyObjectType, registry: OntologyRegistry | undefined): string {
  const declaration = ontologyDeclarationOf(objectType)
  return registry?.objectTypeOf(objectType)?.name ?? (declaration?.kind === 'object' ? declaration.label : '')
}

/**
 * List the fields of a zod object. A description is the field's
 * `.describe()`, empty when there is none. A field with a default or marked
 * optional is not required; `.nullable()` alone keeps it required.
 * @param fieldsSchema - a zod object: an action's fields, or the schema of `ontologyParams`.
 * @param depth - how many levels of nested objects to expand.
 * @param registry - names a referenced object type by its export name; without it the type is the object's label.
 * @returns one detail per field, in the order the object declares them.
 * @throws when the schema is not a zod object.
 */
export function describeOntologyFields(fieldsSchema: ZodSchema, depth: number = ONTOLOGY_FIELD_NESTING_DEPTH, registry?: OntologyRegistry): OntologyFieldDetail[] {
  return fieldDetailsOfShape(requiredShapeOf(fieldsSchema), depth, registry)
}

/**
 * The outermost object reference fields of a zod object.
 * @param fieldsSchema - a zod object.
 * @returns field name to the referenced object type and whether the field is a list.
 * @throws when the schema is not a zod object.
 */
export function ontologyReferenceFields(fieldsSchema: ZodSchema): Map<string, { objectType: OntologyObjectType; many: boolean }> {
  const references = new Map<string, { objectType: OntologyObjectType; many: boolean }>()
  for (const [name, fieldSchema] of Object.entries(requiredShapeOf(fieldsSchema))) {
    const fieldType = fieldTypeOf(fieldSchema)
    if (fieldType.reference !== undefined) references.set(name, { objectType: fieldType.reference, many: fieldType.many })
  }
  return references
}

function* referencePathsIn(schema: ZodSchema, path: string, walked: ReadonlySet<ZodSchema>): Generator<string> {
  const { inner } = unwrapZodField(schema)
  if (referencedObjectTypeOf(inner) !== undefined) {
    yield path
    return
  }
  if (walked.has(inner)) return
  const nowWalked = new Set(walked).add(inner)
  const def = zodDefOf(inner)
  switch (def.type) {
    case 'object':
      for (const [name, fieldSchema] of Object.entries(def.shape)) yield* referencePathsIn(fieldSchema, `${path}.${name}`, nowWalked)
      break
    case 'array':
      yield* referencePathsIn(def.element, path, nowWalked)
      break
    case 'set':
    case 'record':
    case 'map':
      yield* referencePathsIn(def.valueType, path, nowWalked)
      break
    case 'union':
      for (const option of def.options) yield* referencePathsIn(option, path, nowWalked)
      break
    case 'tuple':
      for (const item of def.items) yield* referencePathsIn(item, path, nowWalked)
      break
    default:
      break
  }
}

/**
 * The fields where `ontologyRef` sits in a position that is not read as a
 * reference, a nested one as a path (`batch.loans`). Only an outermost field
 * that is `ontologyRef(X)`, optional or not, or `z.array(ontologyRef(X))` is
 * a reference. Anywhere else (a record's value, a tuple's item, a union's
 * branch, a list of lists, inside a nested object) the number is never
 * replaced by the object, and the function receives the number.
 * @param fieldsSchema - a zod object.
 * @returns the misplaced paths, each once.
 * @throws when the schema is not a zod object.
 */
export function ontologyMisplacedObjectTypes(fieldsSchema: ZodSchema): string[] {
  const misplaced = new Set<string>()
  for (const [name, fieldSchema] of Object.entries(requiredShapeOf(fieldsSchema))) {
    if (fieldTypeOf(fieldSchema).reference !== undefined) continue
    for (const path of referencePathsIn(fieldSchema, name, new Set())) misplaced.add(path)
  }
  return [...misplaced]
}

/**
 * What the caller fills in to reference an object: the object's `idLabel` when it declares one.
 * @param objectType - the referenced object type: its handle, which is also its asset's `declared`.
 * @returns the words, `编号` when the object type has neither an `idLabel` nor a label.
 */
export function ontologyReferenceIdWords(objectType: object): string {
  const declaration = ontologyDeclarationOf(objectType)
  if (declaration?.kind !== 'object') return '编号'
  if (declaration.idLabel !== '') return declaration.idLabel
  return declaration.label === '' ? '编号' : `${declaration.label}的编号`
}
