/**
 * The `flywheelStoreInsight` service day by day and across agents: the trend
 * over a span, the days of a month, the latest day, and the fleet summary.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { MORNING, flywheelDatabaseFile, mountFlywheelStore, runOnFlywheelTables, sampleJudging, syncHelper } from './fixtures/flywheel-store-host.ts'
import { TODAY, TOMORROW, YESTERDAY, morningPlus, recordInsightTurns } from './fixtures/insight-turns.ts'

async function insertReport(ctx: Context, day: string, revision: number, status: string): Promise<void> {
  await runOnFlywheelTables(ctx, `insert into flywheel_daily_reports (agent_id, day, revision, status, created_at) values ('helper', '${day}', ${String(revision)}, '${status}', ${String(MORNING)})`)
}

describe('flywheelStoreInsight.trends', () => {
  test('a trend has a point for every day of the span, and a report only where an attempt completed', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, askedAt: morningPlus(-3), score: 5 },
      { sessionId: 'b', turn: 1, askedAt: morningPlus(-3), score: 2 },
      { sessionId: 'c', turn: 1, askedAt: morningPlus(-3), score: 1, evaluation: { verification: 'verification_failed' } },
      { sessionId: 'd', turn: 1, askedAt: morningPlus(-1), score: 1, evaluation: { verification: 'verification_failed' } },
      { sessionId: 'e', turn: 1, score: 4 },
      { sessionId: 'f', turn: 1, askedAt: morningPlus(-4), score: 4 },
      { sessionId: 'g', turn: 1, score: 0 },
    ], 'other')
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, askedAt: morningPlus(-3), score: 5 },
      { sessionId: 'b', turn: 1, askedAt: morningPlus(-3), score: 2 },
      { sessionId: 'c', turn: 1, askedAt: morningPlus(-3), score: 1, evaluation: { verification: 'verification_failed' } },
      { sessionId: 'd', turn: 1, askedAt: morningPlus(-1), score: 1, evaluation: { verification: 'verification_failed' } },
      { sessionId: 'e', turn: 1, score: 4 },
      { sessionId: 'f', turn: 1, askedAt: morningPlus(-4), score: 4 },
    ])
    await insertReport(ctx, '2026-03-07', 1, 'failed')
    await insertReport(ctx, '2026-03-07', 2, 'completed')
    await insertReport(ctx, '2026-03-08', 1, 'completed')
    await insertReport(ctx, YESTERDAY, 1, 'failed')
    await insertReport(ctx, TODAY, 1, 'pending')

    const points = await ctx.flywheelStoreInsight.trends('helper', { fromDay: '2026-03-07', toDay: TODAY })

    expect(points).toEqual([
      { day: '2026-03-07', evaluatedCount: 3, score: 3.5, hasReport: true },
      { day: '2026-03-08', evaluatedCount: 0, score: null, hasReport: true },
      { day: YESTERDAY, evaluatedCount: 1, score: null, hasReport: false },
      { day: TODAY, evaluatedCount: 1, score: 4, hasReport: false },
    ])
  })

  test('a trend crosses a month and a leap day one day at a time', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())

    const points = await ctx.flywheelStoreInsight.trends('helper', { fromDay: '2028-02-28', toDay: '2028-03-01' })

    expect(points.map(point => point.day)).toEqual(['2028-02-28', '2028-02-29', '2028-03-01'])
    expect(await ctx.flywheelStoreInsight.trends('helper', { fromDay: TODAY, toDay: YESTERDAY })).toEqual([])
  })
})

describe('flywheelStoreInsight.calendar and latestDay', () => {
  test('a month lists its days that have a judged turn or a completed report, and no day of another month', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    const lastOfFebruary = Date.UTC(2026, 1, 28, 4, 0, 0)
    const lastOfMarch = Date.UTC(2026, 2, 31, 15, 0, 0)
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, askedAt: lastOfFebruary },
      { sessionId: 'b', turn: 1 },
      { sessionId: 'b', turn: 2 },
      { sessionId: 'c', turn: 1, askedAt: lastOfMarch },
      { sessionId: 'c', turn: 2, askedAt: lastOfMarch + 3_600_000 },
    ])
    await recordInsightTurns(ctx, [{ sessionId: 'z', turn: 1, askedAt: morningPlus(2) }], 'other')
    await insertReport(ctx, '2026-03-02', 1, 'completed')
    await insertReport(ctx, '2026-03-03', 1, 'failed')
    await insertReport(ctx, TODAY, 1, 'completed')
    await insertReport(ctx, '2026-04-01', 1, 'completed')

    expect(await ctx.flywheelStoreInsight.calendar('helper', '2026-03')).toEqual([
      { day: '2026-03-02', evaluatedTurns: 0, hasReport: true },
      { day: TODAY, evaluatedTurns: 2, hasReport: true },
      { day: '2026-03-31', evaluatedTurns: 1, hasReport: false },
    ])
    expect(await ctx.flywheelStoreInsight.calendar('helper', '2026-02')).toEqual([{ day: '2026-02-28', evaluatedTurns: 1, hasReport: false }])
    expect(await ctx.flywheelStoreInsight.calendar('helper', '2026-05')).toEqual([])
  })

  test('the latest day is the agent\'s own last day with a judged turn', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await recordInsightTurns(ctx, [{ sessionId: 'a', turn: 1, askedAt: morningPlus(-1) }, { sessionId: 'b', turn: 1 }])
    await recordInsightTurns(ctx, [{ sessionId: 'z', turn: 1, askedAt: morningPlus(1) }], 'other')

    expect(await ctx.flywheelStoreInsight.latestDay('helper')).toBe(TODAY)
    expect(await ctx.flywheelStoreInsight.latestDay('other')).toBe(TOMORROW)
  })
})

describe('flywheelStoreInsight.fleetSummary', () => {
  test('the fleet summary lists each agent by id with its turns by skill, and counts a user once across agents', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStoreAgents.sync({ agentId: 'aide', skills: [{ capabilityId: ':general', name: 'General answer', description: 'Answers without a skill.' }, { capabilityId: 'skill-orders', skill: 'orders', name: 'Order lookup', description: 'Finds an order.' }], now: MORNING })
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, capability: 'Refunds', score: 5 },
      { sessionId: 'b', turn: 1, capability: 'Order lookup', score: 2, record: { userId: 'u2' } },
      { sessionId: 'c', turn: 1, capability: 'Order lookup', score: 1, evaluation: { verification: 'verification_failed' } },
      { sessionId: 'd', turn: 1, capability: 'Order lookup', score: 4, outcome: 'rejected' },
      { sessionId: 'e', turn: 1, score: 1, evaluation: { newDemand: { label: 'Gift cards', goal: 'Buy a gift card.' } } },
      { sessionId: 'f', turn: 1, capability: 'Gift cards', score: 4 },
      { sessionId: 'g', turn: 1, askedAt: morningPlus(-1), capability: 'Refunds', score: 0, record: { userId: 'u9' } },
    ])
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, capability: 'General answer', score: 3 },
      { sessionId: 'b', turn: 1, askedAt: morningPlus(1), capability: 'Order lookup', score: 4, record: { userId: 'u3' } },
    ], 'aide')
    await ctx.flywheelStore.recordEvaluation({ agentId: 'aide', sessionId: 'c', turn: 1, askedAt: MORNING, outcome: 'completed', firstTurn: true, questionExcerpt: 'no owner', judging: sampleJudging({ score: 5 }) }, { now: MORNING })

    const fleet = await ctx.flywheelStoreInsight.fleetSummary({ fromDay: TODAY, toDay: TOMORROW })

    const noIssues = { open: 0, confirmed: 0, fixed: 0, awaitingCase: 0, handledInWindow: 0, convertedInWindow: 0 }
    expect(fleet).toEqual({
      fromDay: TODAY,
      toDay: TOMORROW,
      userCount: 3,
      agents: [
        {
          agentId: 'aide', turnCount: 3, scoreSum: 12, scoredCount: 3, lowCount: 0, newDemandCount: 0, issues: noIssues,
          skills: [
            { name: 'General answer', turnCount: 1, scoredCount: 1, lowCount: 0 },
            { skill: 'orders', name: 'Order lookup', turnCount: 1, scoredCount: 1, lowCount: 0 },
          ],
        },
        {
          agentId: 'helper', turnCount: 6, scoreSum: 16, scoredCount: 5, lowCount: 2, newDemandCount: 1, issues: noIssues,
          skills: [
            { skill: 'orders', name: 'Order lookup', turnCount: 3, scoredCount: 2, lowCount: 1 },
            { name: 'Gift cards', turnCount: 1, scoredCount: 1, lowCount: 0 },
            { skill: 'refunds', name: 'Refunds', turnCount: 1, scoredCount: 1, lowCount: 0 },
          ],
        },
      ],
    })
  })

  test('the fleet summary reads the agents the store knows, and leaves out the turns and users of any other', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [{ sessionId: 'a', turn: 1, capability: 'Refunds', score: 5 }])
    await recordInsightTurns(ctx, [{ sessionId: 'a', turn: 1, score: 2, record: { userId: 'u7' } }], 'stranger')

    const fleet = await ctx.flywheelStoreInsight.fleetSummary({ fromDay: TODAY, toDay: TODAY })

    expect(fleet.agents.map(agent => [agent.agentId, agent.turnCount])).toEqual([['helper', 1]])
    expect(fleet.userCount).toBe(1)
  })

  test('the fleet summary counts a merged candidate\'s turns under the skill it was merged into', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, evaluation: { newDemand: { label: 'Gift cards', goal: 'Buy a gift card.' } } },
      { sessionId: 'b', turn: 1, capability: 'Gift cards', score: 2 },
      { sessionId: 'c', turn: 1, capability: 'Refunds', score: 5 },
    ])
    await runOnFlywheelTables(ctx, `update flywheel_capabilities set merged_into = 'skill-refunds' where kind = 'candidate'`)

    const fleet = await ctx.flywheelStoreInsight.fleetSummary({ fromDay: TODAY, toDay: TODAY })

    expect(fleet.agents).toMatchObject([{ agentId: 'helper', turnCount: 3, skills: [{ skill: 'refunds', name: 'Refunds', turnCount: 2, scoredCount: 2, lowCount: 1 }] }])
  })
})
