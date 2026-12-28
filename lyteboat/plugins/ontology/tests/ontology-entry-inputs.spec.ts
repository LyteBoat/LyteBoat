import { expect, test } from 'vitest'
import { z } from 'zod'
import { accept, ontologyAction, ontologyCalculation, ontologyLink, ontologyObject, ontologyOptional, ontologyParams, ontologyRef, OntologyRegistry, ontologyRule } from '@lyteboat/ontology'
import {
  illegalOntologyParams,
  lackingOntologyParams,
  mergeOntologyEntryInputs,
  OntologyCallerParams,
  ontologyLackingParamErrors,
  ontologyParamErrorsReason,
} from '../src/ontology-entry-inputs.ts'
import { describeOntologyFields, ontologyMisplacedObjectTypes, ontologyReferenceFields, ontologyReferenceIdWords } from '../src/ontology-field-details.ts'
import { OntologyRunTrace } from '../src/ontology-run-trace.ts'
import { ontologyPlainValue, ontologyValueDigest } from '../src/ontology-query-results.ts'

const parcelFields = z.object({ id: z.string(), order_id: z.string(), shipped: z.boolean() })
type ParcelFields = z.infer<typeof parcelFields>
const Parcel = ontologyObject({ label: '包裹', description: '订单拆出来的一个包裹。', idLabel: '包裹号', fields: parcelFields })
const Order = ontologyObject({
  label: '订单',
  description: '网店里的一笔订单。',
  fields: z.object({ id: z.string() }),
  links: { parcels: ontologyLink<ParcelFields>(() => Parcel, { many: true }) },
})

const quoteParams = z.object({
  quantity: z.int().min(1).describe('买几件'),
  delivery: z.enum(['home', 'pickup', '']).default('home').describe('怎么送'),
  coupon: z.string().max(8).optional(),
  lines: z.array(z.object({ sku: z.string().describe('货号'), count: z.int() })).optional(),
})
const quote = ontologyCalculation({
  on: Order,
  label: '报价',
  description: '按件数和送法报价。',
  facts: { params: ontologyParams(quoteParams) },
  compute: ({ params }) => params.quantity,
})
const parcelsToCancel = z.object({ parcels: z.array(ontologyRef(Parcel)).describe('要取消的包裹') })
const parcels_belong_to_order = ontologyRule({
  on: Order,
  label: '包裹都是这个订单的',
  description: '要取消的包裹得是这个订单的。',
  facts: { order: Order, params: ontologyParams(parcelsToCancel) },
  decide: () => accept(),
})
const quote_is_fair = ontologyRule({
  on: Order,
  label: '报价合理',
  description: '报价得算得出来。',
  facts: { quote, channel: ontologyOptional(ontologyParams(z.object({ channel: z.enum(['app', 'store']) }))) },
  decide: () => accept(),
})
const CancelParcels = ontologyAction({
  on: Order,
  label: '取消包裹',
  description: '取消订单里还没发货的几个包裹。',
  requires: [parcels_belong_to_order],
  fields: z.strictObject({ parcels: z.array(ontologyRef(Parcel)).min(1).describe('要取消的包裹'), reason: z.string().default('').describe('取消原因') }),
  facts: { order: Order },
  submit: async () => ({ ref: 'R', summary: '' }),
})

function orderRegistry(): OntologyRegistry {
  const registry = new OntologyRegistry()
  registry.registerModule('order', 'order.all', { Order, Parcel, quote, parcels_belong_to_order, quote_is_fair, CancelParcels })
  return registry
}

function inputsOf(registry: OntologyRegistry, declared: object): ReturnType<typeof mergeOntologyEntryInputs> {
  return mergeOntologyEntryInputs(registry, registry.assetOf(declared)!)
}

test('describeOntologyFields lists name, type, required, description, choices, many, and nested fields', () => {
  expect(describeOntologyFields(quoteParams)).toEqual([
    { name: 'quantity', type: 'integer', required: true, description: '买几件' },
    { name: 'delivery', type: 'string', required: false, description: '怎么送', choices: ['home', 'pickup'] },
    { name: 'coupon', type: 'string', required: false, description: '' },
    {
      name: 'lines', type: 'object', required: false, description: '', many: true,
      fields: [{ name: 'sku', type: 'string', required: true, description: '货号' }, { name: 'count', type: 'integer', required: true, description: '' }],
    },
  ])
})

test('deviation: a field type is written in zod words, and a nested object has no class name', () => {
  const everyType = z.object({ a: z.string(), b: z.number(), c: z.boolean(), d: z.iso.date(), e: z.iso.datetime(), f: z.record(z.string(), z.number()), g: z.union([z.string(), z.int()]), h: z.object({}) })
  expect(describeOntologyFields(everyType).map(field => field.type)).toEqual(['string', 'number', 'boolean', 'date', 'datetime', 'object', 'string | integer', 'object'])
})

test('a reference field names the object type by its export name and says what number to fill in', () => {
  const registry = orderRegistry()
  expect(describeOntologyFields(parcelsToCancel, undefined, registry)).toEqual([
    { name: 'parcels', type: 'Parcel', required: true, description: '要取消的包裹', many: true, reference: { object: 'Parcel', id_label: '包裹号' } },
  ])
  expect([...ontologyReferenceFields(parcelsToCancel)]).toEqual([['parcels', { objectType: Parcel, many: true }]])
  expect(ontologyReferenceIdWords(Order)).toBe('订单的编号')
})

test('a reference inside a nested object, a record, or a list of lists is reported as misplaced', () => {
  const misplaced = z.object({ batch: z.object({ parcels: z.array(ontologyRef(Parcel)) }), byName: z.record(z.string(), ontologyRef(Parcel)), grid: z.array(z.array(ontologyRef(Parcel))), fine: ontologyRef(Parcel).optional() })
  expect(ontologyMisplacedObjectTypes(misplaced)).toEqual(['batch.parcels', 'byName', 'grid'])
})

test('a rule merges the inputs of the calculation it reads, and an optional use makes its fields optional', () => {
  const inputs = inputsOf(orderRegistry(), quote_is_fair)
  expect(inputs.fields.map(field => `${field.name}:${field.required}`)).toEqual(['quantity:true', 'delivery:false', 'coupon:false', 'lines:false', 'channel:false'])
  expect(inputs.models).toHaveLength(2)
  expect(inputs.requiredModels.size).toBe(1)
  expect(inputs.takesUncheckedParams).toBe(false)
})

test('an action keeps its own fields, and its reference field resolves to the registered object type', () => {
  const inputs = inputsOf(orderRegistry(), CancelParcels)
  expect(inputs.fields.map(field => field.name)).toEqual(['parcels', 'reason'])
  expect(inputs.references.get('parcels')).toMatchObject({ many: true, objectType: { assetId: 'order.Parcel' } })
  expect(inputs.conflicts).toEqual([])
  expect(inputs.referenceIssues).toEqual([])
})

test('wrong inputs are named in Chinese with the given value, and an extra key lists what can be filled in', () => {
  const inputs = [inputsOf(orderRegistry(), quote)]
  const callerParams = new OntologyCallerParams({ quantity: 0, delivery: 'drone', coupon: 'TOO-LONG-COUPON', lines: [{ sku: 1, count: 1.5 }], colour: 'red' })
  const errors = illegalOntologyParams(inputs, callerParams)
  expect(errors).toEqual([
    { name: 'colour', message: '没有这个输入，能填的有：quantity、delivery、coupon、lines' },
    { name: 'quantity', message: '不能小于 1（给的是 0）' },
    { name: 'delivery', message: '只能是 home 或 pickup（给的是 drone）' },
    { name: 'coupon', message: '最多 8 个字（给的是 TOO-LONG-COUPON）' },
    { name: 'lines.0.sku', message: '要填字符串（给的是 1）' },
    { name: 'lines.0.count', message: '要填整数，不带小数（给的是 1.5）' },
  ])
  expect(ontologyParamErrorsReason(errors.slice(1, 2), ['lines.0.sku'])).toBe('params 不合法：quantity 不能小于 1（给的是 0）。还缺参数：lines.0.sku')
})

test('a missing required input is lacking at whatever depth, and a schema given no field at all is lacking only where it is required', () => {
  const registry = orderRegistry()
  const partly = new OntologyCallerParams({ lines: [{ count: 2 }] })
  expect(lackingOntologyParams([inputsOf(registry, quote)], partly)).toEqual(['quantity', 'lines.0.sku'])
  expect(illegalOntologyParams([inputsOf(registry, quote)], partly)).toEqual([])
  expect(lackingOntologyParams([inputsOf(registry, quote_is_fair)], new OntologyCallerParams())).toEqual(['quantity'])
  expect(ontologyLackingParamErrors(['quantity'])).toEqual([{ name: 'quantity', message: '还没给' }])
})

test('deviation: a number given as a string is wrong, where the reference implementation would convert it', () => {
  const errors = illegalOntologyParams([inputsOf(orderRegistry(), quote)], new OntologyCallerParams({ quantity: '3' }))
  expect(errors).toEqual([{ name: 'quantity', message: '要填整数（给的是 3）' }])
})

test('a reference field that already holds the fetched objects validates by their numbers and hands the objects on', () => {
  const parcel = { id: 'PK-1', order_id: 'SO-1', shipped: false }
  const checked = new OntologyCallerParams({ parcels: [parcel] }).ofModel(parcelsToCancel)
  expect(checked).toEqual({ value: { parcels: [parcel] }, absent: false, lacking: [], errors: [] })
  expect(new OntologyCallerParams({ parcels: [7] }).ofModel(parcelsToCancel).errors).toEqual([{ name: 'parcels.0', message: '要填包裹号（给的是 7）' }])
})

test('a trace keeps the worst outcome of a line, merges lines over links, and forgives misses when the subject does not exist', async () => {
  const trace = new OntologyRunTrace()
  trace.addRead('order.rule', 'reads', 'order.Order.parcels', { found: true })
  trace.addRead('order.rule', 'reads', 'order.Parcel', { found: false })
  trace.add('order.rule', 'applies_to', 'order.Order', 'refused')
  trace.stop('order.Source', { missed: true })
  trace.stop('order.rule', { missed: false })
  expect([trace.stoppedAt, trace.missed, trace.started]).toEqual(['order.Source', true, true])
  expect(trace.steps({ 'order.Order.parcels': 'order.Parcel' })).toEqual([
    { sourceId: 'order.rule', kind: 'applies_to', targetId: 'order.Order', outcome: 'refused' },
    { sourceId: 'order.rule', kind: 'reads', targetId: 'order.Parcel', outcome: 'missed' },
  ])
  trace.markAbsent()
  expect(trace.subjectAbsent).toBe(true)
  expect(trace.steps({})[1]?.outcome).toBe('passed')
  await expect(trace.fetching('order.Source', 'order.Order', async () => { throw new Error('down') })).rejects.toThrow('down')
  expect(trace.subjectAbsent).toBe(false)
})

test('a plain value turns dates, maps, and sets into JSON, and a digest ignores key order', () => {
  expect(ontologyPlainValue({ at: new Date('2026-01-31T08:00:00Z'), tags: new Set(['b', 'a']), byId: new Map([['k', undefined]]) })).toEqual({ at: '2026-01-31T08:00:00.000Z', tags: ['a', 'b'], byId: { k: null } })
  expect(ontologyValueDigest({ a: 1, b: [1, 2] })).toBe(ontologyValueDigest({ b: [1, 2], a: 1 }))
  expect(ontologyValueDigest({ a: 1 })).not.toBe(ontologyValueDigest({ a: 2 }))
})
