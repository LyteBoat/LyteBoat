import { expect, test } from 'vitest'
import { OntologyRunTrace } from '../src/ontology-run-trace.ts'
import { BUYER_U001, BUYER_U002, orderDomainRunner } from './order-domain-fixture.ts'

test('readObject fetches an object the actor owns with its evidence', async () => {
  const read = await orderDomainRunner().readObject('order.Order', 'SO-1002', BUYER_U001)
  expect(read).toMatchObject({ found: true, forbidden: false, absent: false, value: { id: 'SO-1002', item: '不锈钢保温杯' } })
  expect(read.evidence.map(evidence => `${evidence.fact}@${evidence.source}:${evidence.found}`)).toEqual(['order@order.DemoOrderSource:true'])
})

test('readObject is forbidden when the guard rule rejects, unknown without an actor, and absent when the provider has none', async () => {
  const runner = orderDomainRunner()
  expect(await runner.readObject('order.Order', 'SO-1002', BUYER_U002)).toMatchObject({ found: false, forbidden: true, reason: '不能看别人的订单', value: null })
  expect(await runner.readObject('order.Order', 'SO-1002')).toMatchObject({ found: false, forbidden: false, reason: '缺少事实：actor（不知道当前用户是谁）' })
  expect(await runner.readObject('order.Order', 'SO-9999', BUYER_U001)).toMatchObject({ found: false, absent: true, reason: '数据源没有返回这个对象' })
  expect(await runner.readObject('order.Nothing', 'SO-1', BUYER_U001)).toMatchObject({ found: false, reason: '没有这个对象类型：order.Nothing' })
})

test('readLink hands back the linked objects, and a link the provider leaves out is not fetched', async () => {
  const runner = orderDomainRunner()
  const read = await runner.readLink('order.Order.parcels', 'SO-1005', BUYER_U001)
  expect(read.found).toBe(true)
  expect(read.value).toMatchObject([{ id: 'PK-5004' }, { id: 'PK-5005' }, { id: 'PK-5006' }])
  const trace = new OntologyRunTrace()
  expect(await runner.readLink('order.Order.parcels', 'SO-1004', BUYER_U001, { trace })).toMatchObject({ found: false, absent: false, reason: '数据源没有返回这条关系' })
  expect([trace.stoppedAt, trace.missed]).toEqual(['order.DemoOrderSource', true])
  expect(await runner.readLink('order.Order.nothing', 'SO-1004', BUYER_U001)).toMatchObject({ found: false, reason: '没有这条关系：order.Order.nothing' })
})

test('compute reads another calculation and a business dictionary entry, each fact fetched once', async () => {
  const computed = await orderDomainRunner().compute('order.shipping_fee', 'SO-1002', undefined, BUYER_U001)
  expect(computed).toMatchObject({ known: true, value: 8, missing: [] })
  expect(computed.evidence.map(evidence => evidence.fact)).toEqual(['order', 'free_shipping_floor'])
})

test('evaluateRules judges the required rule first, and its rejection is the rule\'s conclusion', async () => {
  const runner = orderDomainRunner()
  const trace = new OntologyRunTrace()
  const [signed] = await runner.evaluateRules(['order.no_parcel_shipped'], 'SO-1003', undefined, BUYER_U002, { trace })
  expect(signed).toMatchObject({ decision: { outcome: 'reject', reason: '订单已签收' }, decidedBy: 'order.order_still_open', stoppedAt: 'order.order_still_open' })
  expect(trace.stoppedAt).toBe('order.order_still_open')
  const [shipped, open] = await runner.evaluateRules(['order.no_parcel_shipped', 'order.order_still_open'], 'SO-1001', undefined, BUYER_U001)
  expect(shipped?.decision).toMatchObject({ outcome: 'reject', reason: '包裹 PK-5001 已发货' })
  expect(open?.decision.outcome).toBe('accept')
  const [accepted] = await runner.evaluateRules(['order.no_parcel_shipped'], 'SO-1002', undefined, BUYER_U001)
  expect(accepted?.decision).toMatchObject({ outcome: 'accept', notice: '取消以后货款原路退回，一般三个工作日到账' })
  const [unknownParcels] = await runner.evaluateRules(['order.no_parcel_shipped'], 'SO-1004', undefined, BUYER_U001)
  expect(unknownParcels).toMatchObject({ decision: { outcome: 'unknown', reason: '缺少事实：parcels（数据源没有返回这条关系）', missing: ['parcels'] }, stoppedAt: 'order.DemoOrderSource' })
})

test('a rule whose input references parcels by number receives the parcels, and a wrong or unknown number is reported', async () => {
  const runner = orderDomainRunner()
  const judge = async (params: unknown) => (await runner.evaluateRules(['order.parcels_belong_to_order'], 'SO-1005', params, BUYER_U001))[0]
  expect((await judge({ parcels: ['PK-5005', 'PK-5006'] }))?.decision.outcome).toBe('accept')
  expect((await judge({ parcels: ['PK-5002'] }))?.decision).toMatchObject({ outcome: 'reject', reason: '包裹 PK-5002 不是这笔订单的' })
  expect(await judge({ parcels: ['PK-0000'] })).toMatchObject({ referenceAbsent: true, decision: { outcome: 'unknown', reason: '没有这个包裹：PK-0000' } })
  expect(await judge({ parcels: 'PK-5005' })).toMatchObject({ paramErrors: [{ name: 'parcels', message: '要填列表，每项是包裹号' }], decision: { reason: 'params 不合法：parcels 要填列表，每项是包裹号' } })
  expect(await judge({ parcels: ['PK-5003'] })).toMatchObject({ forbidden: true, decision: { outcome: 'reject', reason: '包裹 PK-5003：不能看别人的包裹' } })
  expect(await judge(undefined)).toMatchObject({ paramsLacking: true, paramErrors: [{ name: 'parcels', message: '还没给' }], decision: { outcome: 'unknown', reason: '还缺参数：parcels', missing: ['parcels'] } })
})

test('findObjects drops the candidates a guard rule does not pass', async () => {
  const runner = orderDomainRunner()
  const search = await runner.findObjects('order.Order', '杯', BUYER_U001)
  expect(search).toMatchObject({ supported: true, searched: true, truncated: false })
  expect(search.candidates).toMatchObject([{ id: 'SO-1002' }, { id: 'SO-1004' }])
  expect((await runner.findObjects('order.Order', '键盘', BUYER_U001)).candidates).toEqual([])
  expect(await runner.findObjects('order.Parcel', '包', BUYER_U001)).toMatchObject({ supported: false, reason: '包裹不支持按名称找，要给编号' })
})
