/**
 * The 业务洞察 page's statistics over a real listener, on judged turns stored
 * through the flywheel's store and turn metrics written as serve's recorder
 * writes them: what the turn metrics add to an agent's alignment (requests,
 * the funnel's totals, tool calls, the earlier span's total), to its trend,
 * and to its month, on the days of the agent's time zone; the store's paths
 * and demands as they are; merging a candidate capability, audited; how long
 * an answer is reused; and the queries the endpoints refuse.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { LyteboatTurnMetric } from '@lyteboat/contracts'
import type { StudioFlywheelAlignment, StudioFlywheelCalendar, StudioFlywheelDemands, StudioFlywheelPaths, StudioFlywheelTrends } from '@lyteboat/contracts/studio-flywheel'
import { DAY, DAY_MS, HOUR_MS, MORNING, ONE_DAY, judgedTurn, recordJudgedTurns, scoredCapability, studioFlywheelFixture, syncFlywheelAgent, turnMetric, writeTurnMetrics } from './studio-flywheel-fixture.ts'

/** Midnight of 2026-03-10 in Asia/Shanghai. */
const MIDNIGHT = Date.parse('2026-03-10T00:00:00+08:00')
const DAYS = { fromDay: DAY, toDay: DAY }

type ToolCall = LyteboatTurnMetric['tools'][number]
const ok = (name: string): ToolCall => ({ name, durationMs: 100, isError: false })
const failed = (name: string): ToolCall => ({ name, isError: true, errorCode: 'TOOL_FAILED' })

/** A new demand's candidate capability of `alpha`, by name. */
async function candidateIdOf(ctx: Context, name: string): Promise<string> {
  const candidate = (await ctx.flywheelStoreAgents.capabilities('alpha')).find(capability => capability.kind === 'candidate' && capability.name === name)
  if (candidate === undefined) throw new Error(`no candidate ${name}`)
  return candidate.capabilityId
}

const CHANGE_ADDRESS = { newDemand: { label: 'Change address', goal: 'Change where an order ships.' } }

describe('flywheel/alignment', () => {
  it('adds the span\'s requests, the funnel\'s totals, the tool calls, and the earlier span\'s total to the judged turns', async () => {
    const { ctx, studio, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [
      judgedTurn(1, { capabilities: [scoredCapability('Order lookup')] }),
      judgedTurn(2, { capabilities: [scoredCapability('Order lookup')] }),
      judgedTurn(1, {}, { sessionId: 's0', askedAt: MORNING - DAY_MS }),
    ])
    writeTurnMetrics(studio, [
      turnMetric(MIDNIGHT, { tools: [ok('skill'), ok('lookup'), failed('lookup')] }),
      turnMetric(MORNING, { tools: [ok('lookup'), ok('lookup'), ok('quote'), ok('skill')] }),
      turnMetric(MORNING + HOUR_MS, { outcome: 'aborted' }),
      turnMetric(MIDNIGHT + DAY_MS - 1),
      turnMetric(MORNING, { sessionId: 's9' }),
      turnMetric(MORNING, { agentId: 'beta', tools: [ok('other')] }),
      turnMetric(MIDNIGHT - 1, { tools: [ok('earlier')] }),
      turnMetric(MORNING - DAY_MS),
      turnMetric(MORNING - DAY_MS + 1),
      turnMetric(MIDNIGHT - DAY_MS),
      turnMetric(MIDNIGHT + DAY_MS),
    ])

    const answer = await get<StudioFlywheelAlignment>(`flywheel/alignment?agent=alpha&${ONE_DAY}`)

    expect(answer.status).toBe(200)
    expect(answer.body).toMatchObject({
      agentId: 'alpha', fromDay: DAY, toDay: DAY,
      totalRequests: 5,
      totals: { evaluatedTurns: 2 },
      funnel: { evaluatedTurns: 2, totalTurns: 5, unevaluatedTurns: 3 },
      previousPeriod: { fromDay: '2026-03-09', toDay: '2026-03-09', evaluatedTurns: 1, totalTurns: 4 },
    })
    expect(answer.body.tools).toEqual([
      { name: 'lookup', callCount: 4, share: 0.8, errorCount: 1, errorRate: 0.25 },
      { name: 'quote', callCount: 1, share: 0.2, errorCount: 0, errorRate: 0 },
    ])
  })

  it('counts the judged turns as the total when the turn metrics hold fewer requests', async () => {
    const { ctx, studio, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(2), judgedTurn(3)])
    writeTurnMetrics(studio, [turnMetric(MORNING)])

    const { body } = await get<StudioFlywheelAlignment>(`flywheel/alignment?agent=alpha&${ONE_DAY}`)

    expect(body).toMatchObject({ totalRequests: 1, funnel: { evaluatedTurns: 3, totalTurns: 3, unevaluatedTurns: 0 }, tools: [] })
  })

  it('answers zeros, no tools, and no earlier span for an agent without a judged turn or a request', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    const { status, body } = await get<StudioFlywheelAlignment>(`flywheel/alignment?agent=alpha&${ONE_DAY}`)

    expect(status).toBe(200)
    expect(body).toMatchObject({ totalRequests: 0, funnel: { evaluatedTurns: 0, totalTurns: 0, unevaluatedTurns: 0 }, tools: [], previousPeriod: null })
  })

  it('cuts the requests\' days in the agent\'s time zone when the Studio is configured for another', async () => {
    const { ctx, studio, get } = await studioFlywheelFixture({ config: { timeZone: 'America/New_York' } })
    await syncFlywheelAgent(ctx)
    writeTurnMetrics(studio, [turnMetric(MIDNIGHT), turnMetric(MIDNIGHT + DAY_MS - 1), turnMetric(MIDNIGHT - 1), turnMetric(MIDNIGHT + DAY_MS)])

    const { body } = await get<StudioFlywheelAlignment>(`flywheel/alignment?agent=alpha&${ONE_DAY}`)

    expect(body.totalRequests).toBe(2)
  })

  it('answers the judged turns with no request count and no tools when the turn metrics do not read', async () => {
    const { ctx, studio, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(1, {}, { sessionId: 's0', askedAt: MORNING - DAY_MS })])
    // A directory where the day's file belongs: the reader finds it and cannot read it.
    mkdirSync(join(studio.metricsDir, '2026-03-10.jsonl'))

    const { status, body } = await get<StudioFlywheelAlignment>(`flywheel/alignment?agent=alpha&${ONE_DAY}`)

    expect(status).toBe(200)
    expect(body).toMatchObject({
      totalRequests: null, tools: [],
      funnel: { evaluatedTurns: 1, totalTurns: 1, unevaluatedTurns: 0 },
      previousPeriod: { evaluatedTurns: 1, totalTurns: 1 },
    })
  })

  it('gives the same answer again within the reuse window when a turn was judged meanwhile, and a new one after a merge', async () => {
    const { ctx, get, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1, CHANGE_ADDRESS)])
    const path = `flywheel/alignment?agent=alpha&${ONE_DAY}`
    const first = await get<StudioFlywheelAlignment>(path)
    await recordJudgedTurns(ctx, [judgedTurn(2)])

    const reused = await get<StudioFlywheelAlignment>(path)
    const otherSpan = await get<StudioFlywheelAlignment>('flywheel/alignment?agent=alpha&from=2026-03-09&to=2026-03-10')
    const merge = await post('flywheel/demands/merge', { agentId: 'alpha', sourceCapabilityId: await candidateIdOf(ctx, 'Change address'), targetCapabilityId: 'skill-orders' })
    const afterMerge = await get<StudioFlywheelAlignment>(path)

    expect(first.body.funnel.evaluatedTurns).toBe(1)
    expect(reused.body).toEqual(first.body)
    expect(otherSpan.body.funnel.evaluatedTurns).toBe(2)
    expect(merge.status).toBe(200)
    expect(afterMerge.body.funnel.evaluatedTurns).toBe(2)
  })
})

describe('flywheel/paths and flywheel/demands', () => {
  it('answer what the store answers for the agent and the span', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [
      judgedTurn(1, { capabilities: [scoredCapability('Order lookup')] }),
      judgedTurn(2, { capabilities: [scoredCapability('Refunds', 2)] }),
      judgedTurn(3, CHANGE_ADDRESS),
    ])
    const query = { agentId: 'alpha', ...DAYS, now: Date.now() }

    const paths = await get<StudioFlywheelPaths>(`flywheel/paths?agent=alpha&${ONE_DAY}`)
    const demands = await get<StudioFlywheelDemands>(`flywheel/demands?agent=alpha&${ONE_DAY}`)

    expect(paths).toEqual({ status: 200, body: JSON.parse(JSON.stringify(await ctx.flywheelStoreInsight.paths(query))) })
    expect(demands).toEqual({ status: 200, body: JSON.parse(JSON.stringify(await ctx.flywheelStoreInsight.demands(query))) })
    expect(paths.body).toMatchObject({
      paths: [{ label: 'Order lookup → Refunds', sessionCount: 1 }],
      entryDistribution: [{ kind: 'capability', name: 'Order lookup', count: 1, share: 1 }],
      exitDistribution: [{ ending: 'high_score', count: 1, share: 1 }],
    })
    expect(demands.body).toMatchObject({ totalNewDemandTurns: 1, demands: [{ name: 'Change address', turnCount: 1 }] })
  })

  it('answer an empty span for an agent without judged turns', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    const paths = await get<StudioFlywheelPaths>(`flywheel/paths?agent=alpha&${ONE_DAY}`)
    const demands = await get<StudioFlywheelDemands>(`flywheel/demands?agent=alpha&${ONE_DAY}`)

    expect(paths.body).toMatchObject({ agentId: 'alpha', fromDay: DAY, toDay: DAY, paths: [] })
    expect(demands.body).toMatchObject({ agentId: 'alpha', totalNewDemandTurns: 0, demands: [], candidates: [] })
  })
})

describe('POST flywheel/demands/merge', () => {
  it('merges a candidate into a capability, writes it to the audit log, and the next demands leave the candidate out', async () => {
    const { ctx, get, post, audit } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1, CHANGE_ADDRESS)])
    const source = await candidateIdOf(ctx, 'Change address')
    const before = await get<StudioFlywheelDemands>(`flywheel/demands?agent=alpha&${ONE_DAY}`)

    const merge = await post('flywheel/demands/merge', { agentId: 'alpha', sourceCapabilityId: source, targetCapabilityId: 'skill-orders' })
    const after = await get<StudioFlywheelDemands>(`flywheel/demands?agent=alpha&${ONE_DAY}`)

    expect(merge).toEqual({ status: 200, body: { merged: true } })
    expect(before.body.candidates.map(candidate => candidate.capabilityId)).toEqual([source])
    expect(after.body.candidates).toEqual([])
    expect(audit().at(-1)).toMatchObject({ actor: 'root', action: 'flywheel.demand.merge', agentId: 'alpha', source, target: 'skill-orders' })
  })

  it('refuses a candidate that is gone or already merged as not found, and writes no audit line', async () => {
    const { ctx, post, audit } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1, CHANGE_ADDRESS)])
    const source = await candidateIdOf(ctx, 'Change address')
    await post('flywheel/demands/merge', { agentId: 'alpha', sourceCapabilityId: source, targetCapabilityId: 'skill-orders' })

    const again = await post('flywheel/demands/merge', { agentId: 'alpha', sourceCapabilityId: source, targetCapabilityId: 'skill-refunds' })
    const unknown = await post('flywheel/demands/merge', { agentId: 'alpha', sourceCapabilityId: 'candidate-nothing', targetCapabilityId: 'skill-orders' })

    expect(again).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(unknown).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    expect(audit().filter(line => line['action'] === 'flywheel.demand.merge')).toHaveLength(1)
  })

  it('refuses a target the candidate cannot merge into as a conflict', async () => {
    const { ctx, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1, CHANGE_ADDRESS)])
    const source = await candidateIdOf(ctx, 'Change address')

    const itself = await post('flywheel/demands/merge', { agentId: 'alpha', sourceCapabilityId: source, targetCapabilityId: source })
    const unknown = await post('flywheel/demands/merge', { agentId: 'alpha', sourceCapabilityId: source, targetCapabilityId: 'skill-nothing' })

    expect(itself).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
    expect(unknown).toMatchObject({ status: 409, body: { error: { code: 'conflict' } } })
  })

  it('refuses a malformed body as invalid and an unknown agent as not found', async () => {
    const { ctx, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    const missing = await post('flywheel/demands/merge', { agentId: 'alpha', sourceCapabilityId: 'candidate-x' })
    const extra = await post('flywheel/demands/merge', { agentId: 'alpha', sourceCapabilityId: 'candidate-x', targetCapabilityId: 'skill-orders', force: true })
    const nobody = await post('flywheel/demands/merge', { agentId: 'nobody', sourceCapabilityId: 'candidate-x', targetCapabilityId: 'skill-orders' })

    expect(missing).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(extra).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(nobody).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
  })
})

describe('flywheel/trends', () => {
  it('answers the fourteen days ending at the day, oldest first, each with its requests', async () => {
    const { ctx, studio, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1)])
    writeTurnMetrics(studio, [
      turnMetric(MORNING), turnMetric(MIDNIGHT),
      turnMetric(MIDNIGHT - 1),
      turnMetric(MIDNIGHT - 13 * DAY_MS),
      turnMetric(MIDNIGHT - 13 * DAY_MS - 1),
      turnMetric(MIDNIGHT + DAY_MS),
    ])

    const { status, body } = await get<StudioFlywheelTrends>(`flywheel/trends?agent=alpha&day=${DAY}`)

    expect(status).toBe(200)
    expect(body.day).toBe(DAY)
    expect(body.points.map(point => point.day)).toEqual([
      '2026-02-25', '2026-02-26', '2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02', '2026-03-03',
      '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10',
    ])
    expect(body.points.map(point => point.requestCount)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2])
    expect(body.points.at(-1)).toMatchObject({ day: DAY, evaluatedCount: 1, hasReport: false, requestCount: 2 })
  })

  it('answers no request counts when the turn metrics do not read', async () => {
    const { ctx, studio, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1)])
    mkdirSync(join(studio.metricsDir, '2026-03-01.jsonl'))

    const { status, body } = await get<StudioFlywheelTrends>(`flywheel/trends?agent=alpha&day=${DAY}`)

    expect(status).toBe(200)
    expect(body.points).toHaveLength(14)
    expect(body.points.every(point => point.requestCount === null)).toBe(true)
    expect(body.points.at(-1)).toMatchObject({ evaluatedCount: 1 })
  })
})

describe('flywheel/calendar', () => {
  it('lists the month\'s days with a judged turn or a request, oldest first, and leaves the others out', async () => {
    const { ctx, studio, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1), judgedTurn(1, {}, { sessionId: 's0', askedAt: MORNING + 2 * DAY_MS })])
    writeTurnMetrics(studio, [
      turnMetric(MORNING), turnMetric(MIDNIGHT),
      turnMetric(MORNING - 5 * DAY_MS),
      turnMetric(Date.parse('2026-03-01T00:00:00+08:00') - 1),
      turnMetric(Date.parse('2026-03-31T23:59:59+08:00')),
      turnMetric(Date.parse('2026-04-01T00:00:00+08:00')),
    ])

    const answer = await get<StudioFlywheelCalendar>('flywheel/calendar?agent=alpha&month=2026-03')

    expect(answer).toEqual({
      status: 200,
      body: {
        month: '2026-03',
        days: [
          { day: '2026-03-05', evaluatedTurns: 0, hasReport: false, requestCount: 1 },
          { day: '2026-03-10', evaluatedTurns: 1, hasReport: false, requestCount: 2 },
          { day: '2026-03-12', evaluatedTurns: 1, hasReport: false, requestCount: 0 },
          { day: '2026-03-31', evaluatedTurns: 0, hasReport: false, requestCount: 1 },
        ],
      },
    })
  })

  it('ends a month on its last day, and lists no day of a month without a turn', async () => {
    const { ctx, studio, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    writeTurnMetrics(studio, [turnMetric(Date.parse('2026-02-28T23:00:00+08:00')), turnMetric(Date.parse('2026-03-01T00:00:00+08:00'))])

    const february = await get<StudioFlywheelCalendar>('flywheel/calendar?agent=alpha&month=2026-02')
    const january = await get<StudioFlywheelCalendar>('flywheel/calendar?agent=alpha&month=2026-01')

    expect(february.body.days).toEqual([{ day: '2026-02-28', evaluatedTurns: 0, hasReport: false, requestCount: 1 }])
    expect(january.body).toEqual({ month: '2026-01', days: [] })
  })

  it('lists only the judged days, without request counts, when the turn metrics do not read', async () => {
    const { ctx, studio, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    await recordJudgedTurns(ctx, [judgedTurn(1)])
    mkdirSync(join(studio.metricsDir, '2026-03-20.jsonl'))

    const { body } = await get<StudioFlywheelCalendar>('flywheel/calendar?agent=alpha&month=2026-03')

    expect(body.days).toEqual([{ day: DAY, evaluatedTurns: 1, hasReport: false, requestCount: null }])
  })
})

describe('what the statistics endpoints refuse', () => {
  it('an agent the store does not know is not found', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    const paths = [
      `flywheel/alignment?agent=nobody&${ONE_DAY}`, `flywheel/paths?agent=nobody&${ONE_DAY}`, `flywheel/demands?agent=nobody&${ONE_DAY}`,
      `flywheel/trends?agent=nobody&day=${DAY}`, 'flywheel/calendar?agent=nobody&month=2026-03', `flywheel/alignment?${ONE_DAY}`,
    ]

    const answers = await Promise.all(paths.map(path => get<{ error: { code: string } }>(path)))

    expect(answers.map(answer => answer.status)).toEqual(paths.map(() => 404))
    expect(answers.every(answer => answer.body.error.code === 'not_found')).toBe(true)
  })

  it('a malformed day, month, or span, a span that runs backwards, and one over 366 days are invalid', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)
    const paths = [
      'flywheel/alignment?agent=alpha&from=2026-03-10',
      'flywheel/alignment?agent=alpha&from=2026-3-1&to=2026-03-10',
      'flywheel/alignment?agent=alpha&from=2026-03-10&to=2026-02-30',
      'flywheel/alignment?agent=alpha&from=2026-03-10&to=2026-03-09',
      'flywheel/paths?agent=alpha&from=2025-03-09&to=2026-03-10',
      'flywheel/demands?agent=alpha&from=yesterday&to=today',
      'flywheel/trends?agent=alpha',
      'flywheel/trends?agent=alpha&day=20260310',
      'flywheel/calendar?agent=alpha',
      'flywheel/calendar?agent=alpha&month=2026-13',
      'flywheel/calendar?agent=alpha&month=2026-3',
      'flywheel/calendar?agent=alpha&month=2026-03-10',
    ]

    const answers = await Promise.all(paths.map(path => get<{ error: { code: string } }>(path)))
    const longest = await get('flywheel/paths?agent=alpha&from=2025-03-10&to=2026-03-10')

    expect(answers.map(answer => answer.status)).toEqual(paths.map(() => 400))
    expect(answers.every(answer => answer.body.error.code === 'invalid_request')).toBe(true)
    expect(longest.status).toBe(200)
  })
})
