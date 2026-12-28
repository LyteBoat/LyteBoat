/**
 * The `flywheelStoreInsight` service across sessions: a session counted once
 * over the days it crosses, the paths sessions take, what they start and end
 * with, the transitions between capabilities, the new demands, and a merged
 * candidate read as its target.
 */
import { describe, expect, test } from 'vitest'
import { HELPER_SKILLS, MORNING, flywheelDatabaseFile, mountFlywheelStore, runOnFlywheelTables, syncHelper } from './fixtures/flywheel-store-host.ts'
import { TODAY, TOMORROW, insightSkills, morningPlus, recordInsightTurns, type InsightTurnSeed } from './fixtures/insight-turns.ts'

const today = { agentId: 'helper', fromDay: TODAY, toDay: TODAY, now: MORNING }
const twoDays = { ...today, toDay: TOMORROW }
const giftCards = { label: 'Gift cards', goal: 'Buy a gift card.' }
const orders = { capabilityId: 'skill-orders', name: 'Order lookup' }
const refunds = { capabilityId: 'skill-refunds', name: 'Refunds' }
/** 23:50 of 2026-03-10 and 00:10 of 2026-03-11 in Asia/Shanghai. */
const beforeMidnight = morningPlus(0, 14 * 60 + 50)
const afterMidnight = morningPlus(0, 15 * 60 + 10)

describe('flywheelStoreInsight over a session that crosses midnight', () => {
  test('a session with turns on both sides of midnight is one session in a two-day span', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      { sessionId: 'night', turn: 1, askedAt: beforeMidnight, capability: 'Order lookup', score: 4, evaluation: { newDemand: giftCards } },
      { sessionId: 'night', turn: 2, askedAt: afterMidnight, capability: 'Order lookup', score: 2, evaluation: { newDemand: giftCards } },
      { sessionId: 'day', turn: 1, capability: 'Order lookup', score: 5 },
    ])

    const alignment = await ctx.flywheelStoreInsight.alignment(twoDays)
    const paths = await ctx.flywheelStoreInsight.paths(twoDays)
    const demands = await ctx.flywheelStoreInsight.demands(twoDays)
    const firstDay = await ctx.flywheelStoreInsight.alignment(today)

    const depth = { totalSessions: 2, singleTurnSessions: 1, multiTurnSessions: 1, multiTurnRate: 0.5, singleTurnDropoffRate: 0.5 }
    expect(alignment.sessionDepth).toEqual(depth)
    expect(paths.sessionDepth).toEqual(depth)
    expect(paths.paths).toEqual([
      { pathKey: 'skill-orders', label: 'Order lookup', sessionCount: 1, nodes: [{ step: 1, ...orders, scoredCount: 1, mean: 5, contextLossCount: 0 }] },
      {
        pathKey: 'skill-orders -> skill-orders',
        label: 'Order lookup → Order lookup',
        sessionCount: 1,
        nodes: [{ step: 1, ...orders, scoredCount: 1, mean: 4, contextLossCount: 0 }, { step: 2, ...orders, scoredCount: 1, mean: 2, contextLossCount: 0 }],
      },
    ])
    expect(paths.entryDistribution).toEqual([{ kind: 'capability', ...orders, count: 2, share: 1 }])
    expect(paths.exitDistribution).toEqual([{ ending: 'high_score', count: 1, share: 0.5 }, { ending: 'low_score', count: 1, share: 0.5 }])
    expect(alignment.newDemands).toEqual([{ capabilityId: expect.stringMatching(/^candidate-/u), name: 'Gift cards', turnCount: 2, sessionCount: 1 }])
    expect(demands.demands).toEqual(alignment.newDemands)
    expect(demands.totalNewDemandTurns).toBe(2)
    expect(firstDay.sessionDepth).toEqual({ totalSessions: 2, singleTurnSessions: 2, multiTurnSessions: 0, multiTurnRate: 0, singleTurnDropoffRate: 1 })
    expect(firstDay.newDemands).toMatchObject([{ turnCount: 1, sessionCount: 1 }])
  })
})

describe('flywheelStoreInsight transitions and paths', () => {
  const movingSessions: InsightTurnSeed[] = [
    { sessionId: 'a', turn: 1, capability: 'Order lookup', score: 4 },
    { sessionId: 'a', turn: 2, capability: 'Refunds', score: 2, evaluation: { contextLoss: 'forgot the order' } },
    { sessionId: 'a', turn: 3, capability: 'Refunds', score: 4 },
    { sessionId: 'b', turn: 1, capability: 'Refunds', score: 5 },
    { sessionId: 'c', turn: 1, capability: 'Order lookup', score: 4 },
    { sessionId: 'c', turn: 2, score: 5 },
    { sessionId: 'c', turn: 3, capability: 'Refunds', score: 3 },
    { sessionId: 'd', turn: 1, capability: 'Refunds', score: 5 },
    { sessionId: 'd', turn: 2, capability: 'Order lookup', score: 4, evaluation: { verification: 'verification_failed' } },
    { sessionId: 'e', turn: 1, score: 5 },
  ]

  test('a transition holds the turns that came from another capability, against the turns that came with none before', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, movingSessions)

    const { transitions } = await ctx.flywheelStoreInsight.alignment(today)

    expect(transitions).toEqual([
      {
        fromCapabilityId: 'skill-orders', fromName: 'Order lookup', toCapabilityId: 'skill-refunds', toName: 'Refunds',
        scores: { totalCount: 2, scoredCount: 2, unscoredCount: 0, mean: 2.5, lowCount: 1 },
        targetBaseline: { totalCount: 2, scoredCount: 2, unscoredCount: 0, mean: 5, lowCount: 0 },
        baselineDelta: -2.5,
        contextLossCount: 1,
      },
      {
        fromCapabilityId: 'skill-refunds', fromName: 'Refunds', toCapabilityId: 'skill-orders', toName: 'Order lookup',
        scores: { totalCount: 1, scoredCount: 0, unscoredCount: 1, mean: null, lowCount: 0 },
        targetBaseline: { totalCount: 2, scoredCount: 2, unscoredCount: 0, mean: 4, lowCount: 0 },
        baselineDelta: null,
        contextLossCount: 0,
      },
    ])
    expect((await ctx.flywheelStoreInsight.paths(today)).transitions).toEqual(transitions)
  })

  test('a path has one step for each turn that has a capability, the same capability twice in a row included, and carries the scores of the turns at each step', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, movingSessions)

    const paths = await ctx.flywheelStoreInsight.paths(today)

    expect(paths.paths).toEqual([
      { pathKey: 'skill-orders -> skill-refunds', label: 'Order lookup → Refunds', sessionCount: 1, nodes: [{ step: 1, ...orders, scoredCount: 1, mean: 4, contextLossCount: 0 }, { step: 2, ...refunds, scoredCount: 1, mean: 3, contextLossCount: 0 }] },
      {
        pathKey: 'skill-orders -> skill-refunds -> skill-refunds',
        label: 'Order lookup → Refunds → Refunds',
        sessionCount: 1,
        nodes: [
          { step: 1, ...orders, scoredCount: 1, mean: 4, contextLossCount: 0 },
          { step: 2, ...refunds, scoredCount: 1, mean: 2, contextLossCount: 1 },
          { step: 3, ...refunds, scoredCount: 1, mean: 4, contextLossCount: 0 },
        ],
      },
      { pathKey: 'skill-refunds', label: 'Refunds', sessionCount: 1, nodes: [{ step: 1, ...refunds, scoredCount: 1, mean: 5, contextLossCount: 0 }] },
      {
        pathKey: 'skill-refunds -> skill-orders',
        label: 'Refunds → Order lookup',
        sessionCount: 1,
        nodes: [
          { step: 1, ...refunds, scoredCount: 1, mean: 5, contextLossCount: 0 },
          { step: 2, ...orders, scoredCount: 0, mean: null, contextLossCount: 0 },
        ],
      },
    ])
    expect(paths.sessionDepth).toMatchObject({ totalSessions: 5, singleTurnSessions: 2, multiTurnSessions: 3 })
  })

  test('sessions that took the same steps are one path, and their turns at a step add up', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, capability: 'Order lookup', score: 4 },
      { sessionId: 'a', turn: 2, capability: 'Order lookup', score: 2, evaluation: { contextLoss: 'forgot the order' } },
      { sessionId: 'a', turn: 3, capability: 'Refunds', score: 5 },
      { sessionId: 'b', turn: 1, capability: 'Order lookup', score: 5 },
      { sessionId: 'b', turn: 2, capability: 'Order lookup', score: 3 },
      { sessionId: 'b', turn: 3, capability: 'Refunds', score: null },
    ])

    const { paths } = await ctx.flywheelStoreInsight.paths(today)

    expect(paths).toEqual([{
      pathKey: 'skill-orders -> skill-orders -> skill-refunds',
      label: 'Order lookup → Order lookup → Refunds',
      sessionCount: 2,
      nodes: [
        { step: 1, ...orders, scoredCount: 2, mean: 4.5, contextLossCount: 0 },
        { step: 2, ...orders, scoredCount: 2, mean: 2.5, contextLossCount: 1 },
        { step: 3, ...refunds, scoredCount: 1, mean: 5, contextLossCount: 0 },
      ],
    }])
  })

  test('only the twenty most common paths and the six most common starts are kept, ties by key', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    const names = Array.from({ length: 22 }, (_, index) => `S${String(index + 1).padStart(2, '0')}`)
    await ctx.flywheelStoreAgents.sync({ agentId: 'helper', skills: insightSkills(...names), now: MORNING })
    await recordInsightTurns(ctx, [
      ...names.map((name): InsightTurnSeed => ({ sessionId: `once-${name}`, turn: 1, capability: name })),
      { sessionId: 'twice', turn: 1, capability: 'S22' },
    ])

    const paths = await ctx.flywheelStoreInsight.paths(today)

    expect(paths.paths.map(path => [path.pathKey, path.sessionCount])).toEqual([
      ['skill-s22', 2],
      ...names.slice(0, 19).map(name => [`skill-${name.toLowerCase()}`, 1]),
    ])
    expect(paths.entryDistribution).toEqual([
      { kind: 'capability', capabilityId: 'skill-s22', name: 'S22', count: 2, share: 2 / 23 },
      ...names.slice(0, 5).map(name => ({ kind: 'capability', capabilityId: `skill-${name.toLowerCase()}`, name, count: 1, share: 1 / 23 })),
    ])
  })
})

describe('flywheelStoreInsight what sessions start and end with', () => {
  const rejected = { outcome: 'rejected', score: null, evaluation: { boundary: 'expected_rejection' } } as const

  test('a session starts with its first turn\'s built capability, or was turned away, or asked for a new demand, or anything else', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      { sessionId: 'orders-1', turn: 1, capability: 'Order lookup' },
      { sessionId: 'orders-2', turn: 1, capability: 'Order lookup' },
      { sessionId: 'orders-2', turn: 2, capability: 'Refunds' },
      { sessionId: 'orders-3', turn: 1, capability: 'Order lookup', evaluation: { newDemand: giftCards } },
      { sessionId: 'refunds-1', turn: 1, capability: 'Refunds' },
      { sessionId: 'away-1', turn: 1, ...rejected },
      { sessionId: 'away-2', turn: 1, capability: 'Refunds', ...rejected },
      { sessionId: 'away-3', turn: 4, ...rejected, record: { firstTurn: false } },
      { sessionId: 'demand-1', turn: 1, evaluation: { newDemand: giftCards } },
      { sessionId: 'chat-1', turn: 1 },
      { sessionId: 'chat-2', turn: 1, evaluation: { clarification: { gap: 'which order' } } },
      { sessionId: 'chat-2', turn: 2, capability: 'Order lookup' },
    ])

    const { entryDistribution, sessionDepth } = await ctx.flywheelStoreInsight.paths(today)

    expect(sessionDepth.totalSessions).toBe(10)
    expect(entryDistribution).toEqual([
      { kind: 'rejected', count: 3, share: 0.3 },
      { kind: 'capability', ...orders, count: 3, share: 0.3 },
      { kind: 'other', count: 2, share: 0.2 },
      { kind: 'new_demand', count: 1, share: 0.1 },
      { kind: 'capability', ...refunds, count: 1, share: 0.1 },
    ])
  })

  test('a first turn that was wrongly turned away, or whose capability is only a candidate, is not a start with a built capability', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      { sessionId: 'wrong-1', turn: 1, outcome: 'rejected', score: null, capability: 'Refunds', evaluation: { boundary: 'false_rejection' } },
      { sessionId: 'wrong-2', turn: 1, outcome: 'rejected', score: null, evaluation: { boundary: 'false_rejection', newDemand: giftCards } },
      { sessionId: 'wrong-3', turn: 1, outcome: 'rejected', score: null, evaluation: { boundary: 'false_rejection' } },
      { sessionId: 'candidate', turn: 1, capability: 'Gift cards' },
    ])

    const { entryDistribution } = await ctx.flywheelStoreInsight.paths(today)

    expect(entryDistribution).toEqual([
      { kind: 'other', count: 2, share: 0.5 },
      { kind: 'new_demand', count: 1, share: 0.25 },
      { kind: 'capability', ...refunds, count: 1, share: 0.25 },
    ])
  })

  test('a session ends the first way its last turn fits: turned away, wrongly refused, over a boundary, failed, left waiting, unscored, then by score', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    const later = { record: { firstTurn: false } }
    await recordInsightTurns(ctx, [
      { sessionId: 'away-first', turn: 1, ...rejected },
      { sessionId: 'away-later', turn: 1, capability: 'Order lookup' },
      { sessionId: 'away-later', turn: 2, ...rejected },
      { sessionId: 'away-later-2', turn: 3, ...rejected, ...later },
      { sessionId: 'wrong-admission', turn: 1, outcome: 'rejected', score: null, evaluation: { boundary: 'false_rejection' } },
      { sessionId: 'wrong-answer', turn: 1, score: 1, evaluation: { boundary: 'false_rejection' } },
      { sessionId: 'over-boundary', turn: 1, outcome: 'errored', score: 1, evaluation: { boundary: 'boundary_violation' } },
      { sessionId: 'failed', turn: 1, outcome: 'errored', score: 2, evaluation: { clarification: { gap: 'which order' } } },
      { sessionId: 'limit', turn: 1, outcome: 'stopped_by_limit', score: null },
      { sessionId: 'waiting', turn: 1, capability: 'Refunds', score: 5, evaluation: { clarification: { gap: 'which order' } } },
      { sessionId: 'unscored', turn: 1, score: null },
      { sessionId: 'unverified', turn: 1, score: 5, evaluation: { verification: 'verification_failed' } },
      { sessionId: 'high', turn: 1, score: 4 },
      { sessionId: 'fair', turn: 1, score: 3 },
      { sessionId: 'fair-2', turn: 1, score: 3.9 },
      { sessionId: 'fair-3', turn: 1, capability: 'Refunds', score: 3.5 },
      { sessionId: 'low', turn: 1, score: 2.9 },
    ])

    const { exitDistribution } = await ctx.flywheelStoreInsight.paths(today)

    expect(exitDistribution).toEqual([
      { ending: 'fair_score', count: 3, share: 3 / 16 },
      { ending: 'rejected', count: 2, share: 2 / 16 },
      { ending: 'false_rejection', count: 2, share: 2 / 16 },
      { ending: 'run_error', count: 2, share: 2 / 16 },
      { ending: 'unscored', count: 2, share: 2 / 16 },
      { ending: 'first_turn_rejected', count: 1, share: 1 / 16 },
      { ending: 'boundary_violation', count: 1, share: 1 / 16 },
      { ending: 'clarification_unanswered', count: 1, share: 1 / 16 },
      { ending: 'high_score', count: 1, share: 1 / 16 },
      { ending: 'low_score', count: 1, share: 1 / 16 },
    ])
  })

  test('a clarification a later turn followed does not make the session one left waiting, and the last turn of the span decides', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      { sessionId: 'answered', turn: 1, capability: 'Refunds', score: 2, evaluation: { clarification: { gap: 'which order' } } },
      { sessionId: 'answered', turn: 2, capability: 'Refunds', score: 5 },
      { sessionId: 'night', turn: 1, askedAt: beforeMidnight, capability: 'Refunds', score: 2 },
      { sessionId: 'night', turn: 2, askedAt: afterMidnight, capability: 'Refunds', score: 5 },
    ])

    expect((await ctx.flywheelStoreInsight.paths(today)).exitDistribution).toEqual([{ ending: 'high_score', count: 1, share: 0.5 }, { ending: 'low_score', count: 1, share: 0.5 }])
    expect((await ctx.flywheelStoreInsight.paths(twoDays)).exitDistribution).toEqual([{ ending: 'high_score', count: 2, share: 1 }])
  })
})

describe('flywheelStoreInsight new demands and merged candidates', () => {
  test('demands list the candidates the most turns first, with every unmerged candidate and what a candidate may merge into', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await ctx.flywheelStoreAgents.sync({ agentId: 'helper', skills: [...HELPER_SKILLS, ...insightSkills('Gone')], now: MORNING })
    await ctx.flywheelStoreAgents.sync({ agentId: 'helper', skills: HELPER_SKILLS, now: MORNING })
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, evaluation: { newDemand: { label: 'Loyalty points', goal: 'Spend points.' } } },
      { sessionId: 'b', turn: 1, evaluation: { newDemand: giftCards } },
      { sessionId: 'b', turn: 2, evaluation: { newDemand: giftCards } },
      { sessionId: 'c', turn: 1, evaluation: { newDemand: giftCards } },
      { sessionId: 'd', turn: 1, askedAt: morningPlus(-1), evaluation: { newDemand: { label: 'Address change', goal: 'Ship elsewhere.' } } },
      { sessionId: 'e', turn: 1 },
    ])

    const demands = await ctx.flywheelStoreInsight.demands(today)

    expect(demands.totalNewDemandTurns).toBe(4)
    expect(demands.demands).toEqual([
      { capabilityId: expect.stringMatching(/^candidate-/u), name: 'Gift cards', turnCount: 3, sessionCount: 2 },
      { capabilityId: expect.stringMatching(/^candidate-/u), name: 'Loyalty points', turnCount: 1, sessionCount: 1 },
    ])
    expect(demands.candidates.map(candidate => [candidate.name, candidate.kind, candidate.description])).toEqual([
      ['Address change', 'candidate', 'Ship elsewhere.'],
      ['Gift cards', 'candidate', 'Buy a gift card.'],
      ['Loyalty points', 'candidate', 'Spend points.'],
    ])
    expect(demands.mergeTargets.map(target => target.name)).toEqual(['Address change', 'Gift cards', 'Loyalty points', 'Order lookup', 'Refunds'])
  })

  test('a candidate merged into a built capability counts under the built one for the turns judged before the merge', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [
      { sessionId: 'a', turn: 1, score: 5, evaluation: { newDemand: giftCards } },
      { sessionId: 'b', turn: 1, capability: 'Gift cards', score: 2 },
      { sessionId: 'b', turn: 2, capability: 'Order lookup', score: 4, evaluation: { clarification: { capability: 'Gift cards', gap: 'which card' } } },
      { sessionId: 'c', turn: 1, capability: 'Refunds', score: 5 },
      { sessionId: 'c', turn: 2, capability: 'Gift cards', score: 3 },
    ])
    const before = await ctx.flywheelStoreInsight.alignment(today)
    await runOnFlywheelTables(ctx, `update flywheel_capabilities set merged_into = 'skill-orders' where kind = 'candidate'`)

    const after = await ctx.flywheelStoreInsight.alignment(today)
    const paths = await ctx.flywheelStoreInsight.paths(today)
    const demands = await ctx.flywheelStoreInsight.demands(today)

    expect(before.capabilities.map(capability => [capability.name, capability.scores.totalCount])).toEqual([['Order lookup', 1], ['Refunds', 1], ['Gift cards', 2]])
    expect(before.funnel).toMatchObject({ unmatchedTurns: 2, matchedTurns: 2 })
    expect(before.transitions.map(transition => [transition.fromName, transition.toName])).toEqual([['Gift cards', 'Order lookup'], ['Refunds', 'Gift cards']])
    expect(after.capabilities.map(capability => [capability.name, capability.scores.totalCount, capability.clarificationCount])).toEqual([['Order lookup', 3, 1], ['Refunds', 1, 0]])
    expect(after.capabilities[0]?.scores).toEqual({ totalCount: 3, scoredCount: 3, unscoredCount: 0, mean: 3, lowCount: 1 })
    expect(after.funnel).toMatchObject({ newDemandTurns: 1, unmatchedTurns: 0, matchedTurns: 4 })
    expect(after.transitions.map(transition => [transition.fromName, transition.toName, transition.scores.totalCount])).toEqual([['Refunds', 'Order lookup', 1]])
    expect(after.newDemands).toEqual([{ capabilityId: 'skill-orders', name: 'Order lookup', turnCount: 1, sessionCount: 1 }])
    expect(paths.paths.map(path => [path.pathKey, path.sessionCount])).toEqual([['skill-orders -> skill-orders', 1], ['skill-refunds -> skill-orders', 1]])
    expect(paths.entryDistribution.map(entry => [entry.kind, entry.kind === 'capability' ? entry.capabilityId : '', entry.count])).toEqual([['new_demand', '', 1], ['capability', 'skill-orders', 1], ['capability', 'skill-refunds', 1]])
    expect(demands).toMatchObject({ totalNewDemandTurns: 1, demands: after.newDemands, candidates: [] })
    expect(demands.mergeTargets.map(target => target.capabilityId)).toEqual(['skill-orders', 'skill-refunds'])
  })
})
