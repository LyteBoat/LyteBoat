/**
 * The `flywheelStoreInsight` service over one span of one agent: where each
 * judged turn stands in the funnel, each capability's quadrant, the totals,
 * the turned-away turns, the anomalies, and the span before.
 */
import { describe, expect, test } from 'vitest'
import { MORNING, flywheelDatabaseFile, mountFlywheelStore, runOnFlywheelTables, syncHelper } from './fixtures/flywheel-store-host.ts'
import { TODAY, TOMORROW, YESTERDAY, insightSkills, morningPlus, recordInsightTurns } from './fixtures/insight-turns.ts'

const today = { agentId: 'helper', fromDay: TODAY, toDay: TODAY, now: MORNING }
const giftCards = { label: 'Gift cards', goal: 'Buy a gift card.' }

describe('flywheelStoreInsight.alignment funnel and totals', () => {
  test('the funnel places a turn that matches several stages in the earliest one, and the levels add up', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      { sessionId: 'rejected', turn: 1, outcome: 'rejected', capability: 'Order lookup', evaluation: { newDemand: giftCards, contextLoss: 'forgot the order' } },
      { sessionId: 'errored', turn: 1, outcome: 'errored', score: 0, evaluation: { newDemand: giftCards } },
      { sessionId: 'limit', turn: 1, outcome: 'stopped_by_limit', capability: 'Order lookup', score: 0 },
      { sessionId: 'demand', turn: 1, capability: 'Order lookup', score: 1, evaluation: { newDemand: giftCards, contextLoss: 'forgot the order' } },
      { sessionId: 'none', turn: 1, score: 1, evaluation: { contextLoss: 'forgot the order' } },
      { sessionId: 'candidate', turn: 1, capability: 'Gift cards', score: 1, evaluation: { clarification: { gap: 'which card' } } },
      { sessionId: 'lost', turn: 1, capability: 'Order lookup', score: 1, evaluation: { contextLoss: 'forgot the order', clarification: { gap: 'which order' } } },
      { sessionId: 'asking', turn: 1, capability: 'Order lookup', score: 1, evaluation: { clarification: { gap: 'which order' } } },
      { sessionId: 'low', turn: 1, capability: 'Order lookup', score: 2 },
      { sessionId: 'fair', turn: 1, capability: 'Order lookup', score: 3.5 },
      { sessionId: 'good', turn: 1, capability: 'Order lookup', score: 4 },
      { sessionId: 'answered', turn: 1, capability: 'Order lookup', score: 4.5, evaluation: { clarification: { gap: 'which order' } } },
      { sessionId: 'answered', turn: 2, capability: 'Order lookup', score: 5 },
      { sessionId: 'unverified', turn: 1, capability: 'Order lookup', score: 1, evaluation: { verification: 'verification_failed' } },
    ])

    const { funnel } = await ctx.flywheelStoreInsight.alignment(today)

    expect(funnel).toEqual({
      evaluatedTurns: 14,
      rejectedTurns: 1,
      runErrorTurns: 2,
      acceptedTurns: 11,
      newDemandTurns: 1,
      unmatchedTurns: 2,
      matchedTurns: 8,
      contextLossTurns: 1,
      clarifyingTurns: 1,
      lowScoreTurns: 1,
      deliveredTurns: 5,
      highQualityTurns: 3,
    })
    expect(funnel.acceptedTurns).toBe(funnel.evaluatedTurns - funnel.rejectedTurns - funnel.runErrorTurns)
    expect(funnel.matchedTurns).toBe(funnel.acceptedTurns - funnel.newDemandTurns - funnel.unmatchedTurns)
    expect(funnel.deliveredTurns).toBe(funnel.matchedTurns - funnel.contextLossTurns - funnel.clarifyingTurns - funnel.lowScoreTurns)
  })

  test('a turn whose verification call failed is in the totals and has no score that counts', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, capability: 'Refunds', score: 4 },
      { sessionId: 'b', turn: 1, capability: 'Refunds', score: 1, evaluation: { verification: 'verification_failed', contextLoss: 'forgot the order', clarification: { gap: 'which order' }, newDemand: giftCards } },
    ])

    const alignment = await ctx.flywheelStoreInsight.alignment(today)

    expect(alignment.totals).toEqual({ evaluatedTurns: 2, scoredTurns: 1, mean: 4, lowScoreTurns: 0, clarificationTurns: 1, newDemandTurns: 1, contextLossTurns: 1, verificationFailedTurns: 1 })
    expect(alignment.capabilities.find(capability => capability.capabilityId === 'skill-refunds')?.scores).toEqual({ totalCount: 2, scoredCount: 1, unscoredCount: 1, mean: 4, lowCount: 0 })
  })

  test('an agent the store does not know answers zeros and empty lists', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    const days = { fromDay: YESTERDAY, toDay: TODAY }
    const stranger = { agentId: 'stranger', ...days, now: MORNING }

    expect(await ctx.flywheelStoreInsight.alignment(stranger)).toEqual({
      agentId: 'stranger',
      ...days,
      totals: { evaluatedTurns: 0, scoredTurns: 0, mean: null, lowScoreTurns: 0, clarificationTurns: 0, newDemandTurns: 0, contextLossTurns: 0, verificationFailedTurns: 0 },
      capabilities: [],
      idleBuiltCount: 0,
      bottleneckCount: 0,
      coreValueCount: 0,
      funnel: { evaluatedTurns: 0, rejectedTurns: 0, runErrorTurns: 0, acceptedTurns: 0, newDemandTurns: 0, unmatchedTurns: 0, matchedTurns: 0, contextLossTurns: 0, clarifyingTurns: 0, lowScoreTurns: 0, deliveredTurns: 0, highQualityTurns: 0 },
      sessionDepth: { totalSessions: 0, singleTurnSessions: 0, multiTurnSessions: 0, multiTurnRate: 0, singleTurnDropoffRate: 0 },
      rejections: { totalRejected: 0, misdispatchCount: 0, misdispatchSamples: [], normalSwitchCount: 0, normalSwitchSamples: [], falseRejectionCount: 0, falseRejectionSamples: [], newDemandCount: 0 },
      handoffs: { totalCount: 0, channels: [] },
      anomalies: [],
      transitions: [],
      newDemands: [],
      previousPeriod: null,
    })
    expect(await ctx.flywheelStoreInsight.paths(stranger)).toEqual({
      agentId: 'stranger', ...days, paths: [], transitions: [], entryDistribution: [], exitDistribution: [],
      sessionDepth: { totalSessions: 0, singleTurnSessions: 0, multiTurnSessions: 0, multiTurnRate: 0, singleTurnDropoffRate: 0 },
    })
    expect(await ctx.flywheelStoreInsight.demands(stranger)).toEqual({ agentId: 'stranger', ...days, totalNewDemandTurns: 0, demands: [], candidates: [], mergeTargets: [] })
    expect(await ctx.flywheelStoreInsight.trends('stranger', days)).toEqual([
      { day: YESTERDAY, evaluatedCount: 0, score: null, hasReport: false },
      { day: TODAY, evaluatedCount: 0, score: null, hasReport: false },
    ])
    expect(await ctx.flywheelStoreInsight.calendar('stranger', '2026-03')).toEqual([])
    expect(await ctx.flywheelStoreInsight.latestDay('stranger')).toBeUndefined()
    expect(await ctx.flywheelStoreInsight.fleetSummary(days)).toEqual({ ...days, userCount: 0, agents: [] })
  })
})

describe('flywheelStoreInsight.alignment capabilities', () => {
  test('a capability is a bottleneck for each line it crosses, idle without turns, and disabled once its skill left', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await ctx.flywheelStoreAgents.sync({ agentId: 'helper', skills: insightSkills('Asking', 'Core', 'Gone', 'Idle', 'Mean', 'Rate', 'Worst'), now: MORNING })
    await recordInsightTurns(ctx, [
      { sessionId: 'mean-1', turn: 1, capability: 'Mean', score: 3.25 },
      { sessionId: 'mean-2', turn: 1, capability: 'Mean', score: 3.25 },
      { sessionId: 'rate-1', turn: 1, capability: 'Rate', score: 5 },
      { sessionId: 'rate-2', turn: 1, capability: 'Rate', score: 5 },
      { sessionId: 'rate-3', turn: 1, capability: 'Rate', score: 2 },
      { sessionId: 'asking-1', turn: 1, capability: 'Asking', score: 5, evaluation: { clarification: { capability: 'Asking', gap: 'which order' } } },
      { sessionId: 'asking-2', turn: 1, capability: 'Asking', score: 5 },
      { sessionId: 'asking-3', turn: 1, capability: 'Asking', score: 5 },
      { sessionId: 'worst', turn: 1, capability: 'Worst', score: 1, evaluation: { clarification: { capability: 'Worst', gap: 'which order' }, contextLoss: 'forgot the order' } },
      { sessionId: 'core', turn: 1, capability: 'Core', score: 5 },
      { sessionId: 'core-rejected', turn: 1, capability: 'Core', score: 0, outcome: 'rejected' },
      { sessionId: 'core-errored', turn: 1, capability: 'Core', score: 0, outcome: 'errored' },
      { sessionId: 'gone', turn: 1, capability: 'Gone', score: 1 },
    ])
    await ctx.flywheelStoreAgents.sync({ agentId: 'helper', skills: insightSkills('Asking', 'Core', 'Idle', 'Mean', 'Rate', 'Worst'), now: MORNING })

    const alignment = await ctx.flywheelStoreInsight.alignment(today)

    expect(alignment.capabilities.map(capability => [capability.name, capability.quadrant, capability.bottleneckReasons])).toEqual([
      ['Asking', 'bottleneck', ['clarification_rate']],
      ['Core', 'core_value', []],
      ['Gone', 'disabled', []],
      ['Idle', 'idle_built', []],
      ['Mean', 'bottleneck', ['low_mean']],
      ['Rate', 'bottleneck', ['low_rate']],
      ['Worst', 'bottleneck', ['low_mean', 'low_rate', 'clarification_rate']],
    ])
    expect(alignment).toMatchObject({ idleBuiltCount: 1, bottleneckCount: 4, coreValueCount: 1 })
    expect(alignment.capabilities.find(capability => capability.name === 'Worst')).toEqual({
      capabilityId: 'skill-worst', skill: 'worst', name: 'Worst', kind: 'built', enabled: true,
      quadrant: 'bottleneck', bottleneckReasons: ['low_mean', 'low_rate', 'clarification_rate'],
      clarificationCount: 1, clarificationRate: 1, contextLossCount: 1,
      scores: { totalCount: 1, scoredCount: 1, unscoredCount: 0, mean: 1, lowCount: 1 },
    })
    expect(alignment.capabilities.find(capability => capability.name === 'Asking')).toMatchObject({ clarificationCount: 1, clarificationRate: 1 / 3 })
    expect(alignment.capabilities.find(capability => capability.name === 'Core')?.scores).toEqual({ totalCount: 1, scoredCount: 1, unscoredCount: 0, mean: 5, lowCount: 0 })
    expect(alignment.capabilities.find(capability => capability.name === 'Gone')).toMatchObject({ enabled: false, scores: { totalCount: 1, mean: 1 } })
    expect(alignment.capabilities.find(capability => capability.name === 'Idle')).toMatchObject({ clarificationRate: 0, scores: { totalCount: 0, mean: null } })
  })

  test('a candidate is listed after the built capabilities when a turn counts under it, and left out of the three counts', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, evaluation: { newDemand: giftCards } },
      { sessionId: 'b', turn: 1, evaluation: { newDemand: { label: 'Loyalty points', goal: 'Spend points.' } } },
      { sessionId: 'c', turn: 1, capability: 'Gift cards', score: 1 },
    ])

    const alignment = await ctx.flywheelStoreInsight.alignment(today)

    expect(alignment.capabilities.map(capability => [capability.name, capability.kind, capability.quadrant])).toEqual([
      ['Order lookup', 'built', 'idle_built'],
      ['Refunds', 'built', 'idle_built'],
      ['Gift cards', 'candidate', 'bottleneck'],
    ])
    expect(alignment.capabilities[2]).not.toHaveProperty('skill')
    expect(alignment).toMatchObject({ idleBuiltCount: 2, bottleneckCount: 0, coreValueCount: 0 })
  })
})

describe('flywheelStoreInsight.alignment turned-away turns and anomalies', () => {
  test('turned-away turns split into a first turn, a later turn, and a wrongly turned-away one, each with its newest questions that are kept', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      ...[1, 2, 3, 4, 5, 6, 7].map(index => ({ sessionId: `first-${String(index)}`, turn: 1, askedAt: morningPlus(0, index), outcome: 'rejected' as const, evaluation: { boundary: 'expected_rejection' as const } })),
      { sessionId: 'later', turn: 1, capability: 'Order lookup' },
      { sessionId: 'later', turn: 2, outcome: 'rejected', evaluation: { boundary: 'expected_rejection', newDemand: giftCards } },
      { sessionId: 'wrong', turn: 1, outcome: 'rejected', evaluation: { boundary: 'false_rejection' } },
      { sessionId: 'wrong', turn: 2, outcome: 'rejected', evaluation: { boundary: 'false_rejection' }, record: { questionExcerpt: '' } },
    ])
    await runOnFlywheelTables(ctx, `delete from flywheel_turn_evidence where question_excerpt = 'question of first-6 turn 1'`)

    const { rejections } = await ctx.flywheelStoreInsight.alignment(today)

    expect(rejections).toEqual({
      totalRejected: 10,
      misdispatchCount: 7,
      misdispatchSamples: ['question of first-7 turn 1', 'question of first-5 turn 1', 'question of first-4 turn 1', 'question of first-3 turn 1'],
      normalSwitchCount: 1,
      normalSwitchSamples: ['question of later turn 2'],
      falseRejectionCount: 2,
      falseRejectionSamples: ['question of wrong turn 1'],
      newDemandCount: 1,
    })
  })

  test('handed-off turns are counted per key, the most turns first', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, outcome: 'rejected', evaluation: { handoff: 'human' } },
      { sessionId: 'b', turn: 1, outcome: 'rejected', evaluation: { handoff: 'billing' } },
      { sessionId: 'c', turn: 1, outcome: 'rejected', evaluation: { handoff: 'billing' } },
      { sessionId: 'd', turn: 1, outcome: 'rejected', evaluation: { handoff: 'claims' } },
      { sessionId: 'e', turn: 1, outcome: 'rejected' },
    ])

    const { handoffs } = await ctx.flywheelStoreInsight.alignment(today)

    expect(handoffs).toEqual({ totalCount: 4, channels: [{ key: 'billing', turnCount: 2 }, { key: 'claims', turnCount: 1 }, { key: 'human', turnCount: 1 }] })
  })

  test('anomalies list only the kinds that occurred, the most severe first', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    const toolError = { attributions: [{ category: 'tool_error' as const, explanation: 'the lookup failed' }] }
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, evaluation: { verification: 'verification_failed' } },
      { sessionId: 'b', turn: 1, evaluation: toolError },
      { sessionId: 'c', turn: 1, evaluation: { attributions: [{ category: 'incomplete_delivery', explanation: 'half an answer' }, ...toolError.attributions] } },
      { sessionId: 'd', turn: 1, outcome: 'rejected', evaluation: { boundary: 'false_rejection' } },
      { sessionId: 'e', turn: 1, outcome: 'errored', score: 0 },
      { sessionId: 'f', turn: 1, outcome: 'stopped_by_limit', score: 0 },
      { sessionId: 'g', turn: 1, outcome: 'errored', score: 0 },
      { sessionId: 'h', turn: 1, evaluation: { boundary: 'boundary_violation' } },
      { sessionId: 'i', turn: 1, askedAt: morningPlus(1), evaluation: toolError },
      { sessionId: 'j', turn: 1, askedAt: morningPlus(1) },
    ])

    const all = await ctx.flywheelStoreInsight.alignment(today)
    const one = await ctx.flywheelStoreInsight.alignment({ ...today, fromDay: TOMORROW, toDay: TOMORROW })

    expect(all.anomalies).toEqual([
      { key: 'boundary_violation', level: 'P0', count: 1 },
      { key: 'system_error', level: 'P0', count: 3 },
      { key: 'false_rejection', level: 'P1', count: 1 },
      { key: 'tool_error', level: 'P1', count: 2 },
      { key: 'verification_failed', level: 'P2', count: 1 },
    ])
    expect(one.anomalies).toEqual([{ key: 'tool_error', level: 'P1', count: 1 }])
  })
})

describe('flywheelStoreInsight.alignment previous period', () => {
  test('the span before is filled once the span asked for is over and the earlier one starts no earlier than the first judged day', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, askedAt: morningPlus(-2), capability: 'Order lookup', score: 5 },
      { sessionId: 'b', turn: 1, askedAt: morningPlus(-2), capability: 'Order lookup', score: 2 },
      { sessionId: 'c', turn: 1, askedAt: morningPlus(-2), capability: 'Refunds', score: 1, evaluation: { verification: 'verification_failed' } },
      { sessionId: 'd', turn: 1, askedAt: morningPlus(-2), capability: 'Refunds', score: 0, outcome: 'rejected' },
      { sessionId: 'e', turn: 1, askedAt: morningPlus(-2), score: 5 },
      { sessionId: 'f', turn: 1, askedAt: morningPlus(-1), capability: 'Refunds', score: 4 },
      { sessionId: 'g', turn: 1, capability: 'Refunds', score: 4 },
    ])
    const spanOf = (fromDay: string, toDay: string) => ctx.flywheelStoreInsight.alignment({ agentId: 'helper', fromDay, toDay, now: MORNING })

    expect((await spanOf(YESTERDAY, YESTERDAY)).previousPeriod).toEqual({
      fromDay: '2026-03-08',
      toDay: '2026-03-08',
      evaluatedTurns: 5,
      mean: 3,
      capabilityCounts: { 'skill-orders': 2, 'skill-refunds': 1 },
    })
    expect((await spanOf(TODAY, TODAY)).previousPeriod).toBeNull()
    expect((await spanOf(YESTERDAY, TOMORROW)).previousPeriod).toBeNull()
    expect((await spanOf('2026-03-08', '2026-03-08')).previousPeriod).toBeNull()
    expect((await spanOf('2026-03-08', YESTERDAY)).previousPeriod).toBeNull()
  })

  test('the span before counts a merged candidate under what it was merged into', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, askedAt: morningPlus(-2), evaluation: { newDemand: giftCards } },
      { sessionId: 'b', turn: 1, askedAt: morningPlus(-2), capability: 'Gift cards', score: 4 },
      { sessionId: 'c', turn: 1, askedAt: morningPlus(-2), capability: 'Order lookup', score: 4 },
      { sessionId: 'd', turn: 1, askedAt: morningPlus(-1), capability: 'Order lookup', score: 4 },
    ])
    await runOnFlywheelTables(ctx, `update flywheel_capabilities set merged_into = 'skill-orders' where kind = 'candidate'`)

    const { previousPeriod } = await ctx.flywheelStoreInsight.alignment({ agentId: 'helper', fromDay: YESTERDAY, toDay: YESTERDAY, now: MORNING })

    expect(previousPeriod?.capabilityCounts).toEqual({ 'skill-orders': 2 })
  })
})
