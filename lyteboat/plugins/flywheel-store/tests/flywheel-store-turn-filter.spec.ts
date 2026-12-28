/**
 * `flywheelStore.listEvaluations` narrowed by the conditions the statistics
 * share with it: a figure of the statistics equals the count of the list it
 * opens, and the list is ordered, paged, and linked to each turn's latest
 * judged review turn.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { FLYWHEEL_FUNNEL_STAGES } from '@lyteboat/contracts/flywheel'
import type { FlywheelInsightAnomaly, FlywheelInsightFunnel, FlywheelFunnelStage, FlywheelTurnFilter, FlywheelTurnReview } from '@lyteboat/contracts/flywheel'
import type { FlywheelEvaluationQuery } from '@lyteboat/flywheel-store'
import { DAY_MS, MINUTE_MS, MORNING, claimReviewJob, flywheelDatabaseFile, mountFlywheelStore, runOnFlywheelTables, sampleReviewCreation, sampleReviewJudging, syncHelper } from './fixtures/flywheel-store-host.ts'
import { TODAY, YESTERDAY, morningPlus, recordInsightTurns, type InsightTurnSeed } from './fixtures/insight-turns.ts'

const todayOnly = { fromDay: TODAY, toDay: TODAY }
const giftCards = { label: 'Gift cards', goal: 'Buy a gift card.' }
const toolFailed = { category: 'tool_error' as const, explanation: 'The lookup timed out.' }

/** One day of agent `helper` with a turn in every funnel stage and under every anomaly; a turn's minute is its place in the list. */
const MIXED_DAY = ([
  { sessionId: 'rejected', turn: 1, outcome: 'rejected', capability: 'Order lookup', score: 4.6, evaluation: { newDemand: giftCards, handoff: 'human' } },
  { sessionId: 'wrongly-rejected', turn: 1, outcome: 'rejected', score: 4.6, evaluation: { boundary: 'false_rejection' } },
  { sessionId: 'errored', turn: 1, outcome: 'errored', score: 0, evaluation: { attributions: [toolFailed] } },
  { sessionId: 'limit', turn: 1, outcome: 'stopped_by_limit', capability: 'Order lookup', score: 0 },
  { sessionId: 'demand', turn: 1, capability: 'Order lookup', score: 1, evaluation: { newDemand: giftCards, contextLoss: 'forgot the order' } },
  { sessionId: 'none', turn: 1, score: 1, evaluation: { contextLoss: 'forgot the order' } },
  { sessionId: 'lost', turn: 1, capability: 'Order lookup', score: 1, evaluation: { contextLoss: 'forgot the order', clarification: { gap: 'which order' } } },
  { sessionId: 'asking', turn: 1, capability: 'Order lookup', score: 1, evaluation: { clarification: { gap: 'which order' } } },
  { sessionId: 'low', turn: 1, capability: 'Order lookup', score: 2, evaluation: { attributions: [toolFailed] } },
  { sessionId: 'fair', turn: 1, capability: 'Refunds', score: 3.5, evaluation: { boundary: 'boundary_violation' } },
  { sessionId: 'good', turn: 1, capability: 'Order lookup', score: 4, evaluation: { verification: 'verified' } },
  { sessionId: 'answered', turn: 1, capability: 'Order lookup', score: 4.5, evaluation: { clarification: { gap: 'which order' } } },
  { sessionId: 'answered', turn: 2, capability: 'Refunds', score: 5 },
  { sessionId: 'unverified', turn: 1, capability: 'Order lookup', score: 1, evaluation: { verification: 'verification_failed' } },
] satisfies InsightTurnSeed[]).map((seed, minute): InsightTurnSeed => ({ ...seed, askedAt: morningPlus(0, minute) }))

async function hostWithMixedDay(): Promise<Context> {
  const ctx = await mountFlywheelStore(flywheelDatabaseFile())
  await syncHelper(ctx)
  await recordInsightTurns(ctx, MIXED_DAY)
  return ctx
}

/** The sessions and turns a listing of agent `helper` answers, as `session/turn`, with what all that match add up to. */
async function listed(ctx: Context, query: Partial<FlywheelEvaluationQuery>): Promise<{ turns: string[]; total: number; scored: number; scoreSum: number }> {
  const { evaluations, ...sums } = await ctx.flywheelStore.listEvaluations({ agentId: 'helper', days: todayOnly, limit: 100, ...query })
  return { turns: evaluations.map(evaluation => `${evaluation.sessionId}/${String(evaluation.turn)}`), ...sums }
}

async function totalOf(ctx: Context, filter: FlywheelTurnFilter): Promise<number> {
  return (await listed(ctx, { filter })).total
}

/** Start a review of turns of session `s1`, and judge each with the review given for it. */
async function reviewTurns(ctx: Context, reviews: Record<number, Partial<FlywheelTurnReview>>, now: number): Promise<Record<number, string>> {
  const turns = Object.keys(reviews).map(Number)
  const created = await ctx.flywheelStoreReviews.create(sampleReviewCreation(turns), now)
  for (let judged = 0; judged < turns.length; judged += 1) {
    const claim = await claimReviewJob(ctx, now)
    const { target } = claim.job
    if (target.kind !== 'review') throw new Error('claimed a job that is no review job')
    await ctx.flywheelStoreReviews.recordTurn(claim, { kind: 'judged', judging: sampleReviewJudging(reviews[target.turn]) }, now)
  }
  return Object.fromEntries(created.turns.map(issue => [issue.turn, issue.id]))
}

describe('flywheelStore.listEvaluations by the statistics\' own rules', () => {
  const FUNNEL_FIELDS: Record<FlywheelFunnelStage, keyof FlywheelInsightFunnel> = {
    rejected: 'rejectedTurns', run_error: 'runErrorTurns', new_demand: 'newDemandTurns', unmatched: 'unmatchedTurns',
    context_loss: 'contextLossTurns', clarifying: 'clarifyingTurns', low_score: 'lowScoreTurns', delivered: 'deliveredTurns',
  }

  test('lists as many turns for each funnel stage as the funnel counts in it, and every turn in one stage', async () => {
    const ctx = await hostWithMixedDay()
    const { funnel } = await ctx.flywheelStoreInsight.alignment({ agentId: 'helper', ...todayOnly, now: MORNING })

    const totals: Record<string, number> = {}
    for (const stage of FLYWHEEL_FUNNEL_STAGES) totals[stage] = await totalOf(ctx, { stage })

    expect(totals).toEqual(Object.fromEntries(FLYWHEEL_FUNNEL_STAGES.map(stage => [stage, funnel[FUNNEL_FIELDS[stage]]])))
    expect(totals).toEqual({ rejected: 2, run_error: 2, new_demand: 1, unmatched: 1, context_loss: 1, clarifying: 1, low_score: 1, delivered: 5 })
    expect(Object.values(totals).reduce((sum, count) => sum + count, 0)).toBe(funnel.evaluatedTurns)
  })

  test('lists as many turns for each anomaly as the anomalies count, and the rest when the anomaly is excluded', async () => {
    const ctx = await hostWithMixedDay()
    const { anomalies } = await ctx.flywheelStoreInsight.alignment({ agentId: 'helper', ...todayOnly, now: MORNING })
    const keys: FlywheelInsightAnomaly['key'][] = ['boundary_violation', 'system_error', 'false_rejection', 'tool_error', 'verification_failed']

    const totals: [string, number, number][] = []
    for (const key of keys) totals.push([key, await totalOf(ctx, { anomaly: key }), await totalOf(ctx, { notAnomaly: key })])

    expect(totals).toEqual(keys.map((key) => {
      const count = anomalies.find(anomaly => anomaly.key === key)?.count ?? 0
      return [key, count, MIXED_DAY.length - count]
    }))
    expect(totals.map(([, count]) => count)).toEqual([1, 2, 1, 2, 1])
  })

  test('reads a score against the two score lines, and a score whose verification failed as none', async () => {
    const ctx = await hostWithMixedDay()

    expect((await listed(ctx, { filter: { quality: 'high' } })).turns).toEqual(['answered/2', 'answered/1', 'good/1', 'wrongly-rejected/1', 'rejected/1'])
    expect((await listed(ctx, { filter: { quality: 'medium' } })).turns).toEqual(['fair/1'])
    expect((await listed(ctx, { filter: { quality: 'low' } })).turns).toEqual(['low/1', 'asking/1', 'lost/1', 'none/1', 'demand/1', 'limit/1', 'errored/1'])
    expect((await listed(ctx, { filter: { quality: 'unscored' } })).turns).toEqual(['unverified/1'])
  })

  test('narrows by each flag, outcome, position, and verification state, and by all conditions given together', async () => {
    const ctx = await hostWithMixedDay()

    expect((await listed(ctx, { filter: { clarification: true } })).turns).toEqual(['answered/1', 'asking/1', 'lost/1'])
    expect((await listed(ctx, { filter: { contextLoss: true } })).turns).toEqual(['lost/1', 'none/1', 'demand/1'])
    expect((await listed(ctx, { filter: { newDemand: true } })).turns).toEqual(['demand/1', 'rejected/1'])
    expect((await listed(ctx, { filter: { handoff: true } })).turns).toEqual(['rejected/1'])
    expect((await listed(ctx, { filter: { outcome: 'rejected' } })).turns).toEqual(['wrongly-rejected/1', 'rejected/1'])
    expect((await listed(ctx, { filter: { outcome: 'run_error' } })).turns).toEqual(['limit/1', 'errored/1'])
    expect((await listed(ctx, { filter: { position: 'followup' } })).turns).toEqual(['answered/2'])
    expect(await totalOf(ctx, { position: 'first' })).toBe(MIXED_DAY.length - 1)
    expect((await listed(ctx, { filter: { verification: 'verified' } })).turns).toEqual(['good/1'])
    expect((await listed(ctx, { filter: { verification: 'verification_failed' } })).turns).toEqual(['unverified/1'])
    expect(await totalOf(ctx, { verification: 'light_only' })).toBe(MIXED_DAY.length - 2)
    expect((await listed(ctx, { filter: { clarification: true, contextLoss: true } })).turns).toEqual(['lost/1'])
    expect(await totalOf(ctx, { clarification: true, outcome: 'rejected' })).toBe(0)
  })

  test('narrows by the primary capability, the one before it, and a new demand\'s candidate, each through a merge', async () => {
    const ctx = await hostWithMixedDay()
    const candidate = (await ctx.flywheelStoreAgents.capabilities('helper')).find(capability => capability.kind === 'candidate')
    if (candidate === undefined) throw new Error('the new demand made no candidate')

    const beforeMerge = await listed(ctx, { filter: { demandCapabilityId: candidate.capabilityId } })
    await ctx.flywheelStoreAgents.mergeDemand('helper', { sourceCapabilityId: candidate.capabilityId, targetCapabilityId: 'skill-refunds', now: MORNING })

    expect(beforeMerge.turns).toEqual(['demand/1', 'rejected/1'])
    expect((await listed(ctx, { filter: { capabilityId: 'skill-refunds' } })).turns).toEqual(['answered/2', 'fair/1'])
    expect((await listed(ctx, { filter: { priorCapabilityId: 'skill-orders' } })).turns).toEqual(['answered/2'])
    expect((await listed(ctx, { filter: { demandCapabilityId: 'skill-refunds' } })).turns).toEqual(['demand/1', 'rejected/1'])
    expect((await listed(ctx, { filter: { demandCapabilityId: candidate.capabilityId } })).turns).toEqual(['demand/1', 'rejected/1'])
    expect(await totalOf(ctx, { capabilityId: 'skill-unknown' })).toBe(0)
  })
})

describe('flywheelStore.listEvaluations with a search text', () => {
  test('finds the text in the session id and in the question excerpt, and nothing in an excerpt that was purged', async () => {
    const ctx = await hostWithMixedDay()

    const bySession = await listed(ctx, { filter: { search: 'answer' } })
    const byExcerpt = await listed(ctx, { filter: { search: 'question of good' } })
    const inAnotherCase = await listed(ctx, { filter: { search: 'Question of good' } })
    await ctx.flywheelStore.purgeExpired(MORNING + 91 * DAY_MS, 90)
    const afterPurge = await listed(ctx, { filter: { search: 'question of good' } })

    expect(bySession.turns).toEqual(['answered/2', 'answered/1'])
    expect(byExcerpt.turns).toEqual(['good/1'])
    expect(inAnotherCase.turns).toEqual([])
    expect(afterPurge.turns).toEqual([])
    expect((await listed(ctx, { filter: { search: 'answer' } })).turns).toEqual(['answered/2', 'answered/1'])
  })

  test('looks for the first 200 characters of a longer text, and takes a wildcard character as itself', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    const longId = `${'s'.repeat(100)}%_${'t'.repeat(20)}`
    await recordInsightTurns(ctx, [{ sessionId: longId, turn: 1 }, { sessionId: 'plain', turn: 1 }])
    await recordInsightTurns(ctx, [{ sessionId: 'long-question', turn: 1, record: { questionExcerpt: 'q'.repeat(200) } }])

    expect((await listed(ctx, { filter: { search: '%' } })).turns).toEqual([`${longId}/1`])
    expect((await listed(ctx, { filter: { search: 's%_t' } })).turns).toEqual([`${longId}/1`])
    expect((await listed(ctx, { filter: { search: `${'q'.repeat(200)} and more than the excerpt holds` } })).turns).toEqual(['long-question/1'])
  })
})

describe('flywheelStore.listEvaluations and deep reviews', () => {
  /** Session `s1`: turn 1 judged `bad` and confirmed, turn 2 judged `bad` then `good` by a later review, turn 3 judged `fair`, turn 4 in a review and not judged, turn 5 in no review. */
  async function hostWithReviewedTurns(): Promise<{ ctx: Context; first: Record<number, string>; second: Record<number, string> }> {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [1, 2, 3, 4, 5].map(turn => ({ sessionId: 's1', turn })))
    const first = await reviewTurns(ctx, { 1: {}, 2: {}, 3: { verdict: 'fair' } }, MORNING + 10 * MINUTE_MS)
    const second = await reviewTurns(ctx, { 2: { verdict: 'good' } }, MORNING + 20 * MINUTE_MS)
    await ctx.flywheelStoreReviews.create(sampleReviewCreation([4]), MORNING + 30 * MINUTE_MS)
    await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: first[1] ?? '', state: 'confirmed', actor: 'ann' }, MORNING + 40 * MINUTE_MS)
    return { ctx, first, second }
  }

  test('narrows by the verdict of the latest judged review turn, by what still waits for a person, and by having none', async () => {
    const { ctx } = await hostWithReviewedTurns()

    expect((await listed(ctx, { filter: { review: 'bad' } })).turns).toEqual(['s1/1'])
    expect((await listed(ctx, { filter: { review: 'good' } })).turns).toEqual(['s1/2'])
    expect((await listed(ctx, { filter: { review: 'fair' } })).turns).toEqual(['s1/3'])
    expect((await listed(ctx, { filter: { review: 'uncertain' } })).turns).toEqual([])
    expect((await listed(ctx, { filter: { review: 'pending' } })).turns).toEqual(['s1/3'])
    expect((await listed(ctx, { filter: { review: 'none' } })).turns).toEqual(['s1/5', 's1/4'])
  })

  test('attaches each turn\'s latest judged review turn only when asked, with or without a filter', async () => {
    const { ctx, first, second } = await hostWithReviewedTurns()
    const store = ctx.flywheelStore
    const links = { 1: { issueId: first[1], verdict: 'bad', confirmState: 'confirmed' }, 2: { issueId: second[2], verdict: 'good', confirmState: 'pending' }, 3: { issueId: first[3], verdict: 'fair', confirmState: 'pending' } }

    const bySession = await store.listEvaluations({ agentId: 'helper', sessionId: 's1', limit: 10, withReviews: true })
    const filtered = await store.listEvaluations({ agentId: 'helper', days: todayOnly, filter: { position: 'followup' }, limit: 10, withReviews: true })
    const narrowedByReview = await store.listEvaluations({ agentId: 'helper', days: todayOnly, filter: { review: 'pending' }, limit: 10, withReviews: true })
    const unasked = await store.listEvaluations({ agentId: 'helper', days: todayOnly, filter: { review: 'pending' }, limit: 10 })

    expect(Object.fromEntries(bySession.evaluations.map(evaluation => [evaluation.turn, evaluation.review]))).toEqual({ ...links, 4: undefined, 5: undefined })
    expect(Object.fromEntries(filtered.evaluations.map(evaluation => [evaluation.turn, evaluation.review]))).toEqual({ 2: links[2], 3: links[3], 4: undefined, 5: undefined })
    expect(narrowedByReview.evaluations.map(evaluation => evaluation.review)).toEqual([links[3]])
    expect(unasked.evaluations[0]).not.toHaveProperty('review')
  })

  test('keeps a turn\'s review link when the judgment\'s long text is purged', async () => {
    const { ctx, first } = await hostWithReviewedTurns()
    await ctx.flywheelStore.purgeExpired(MORNING + 91 * DAY_MS, 90)

    const { evaluations } = await ctx.flywheelStore.listEvaluations({ agentId: 'helper', sessionId: 's1', limit: 10, withReviews: true })

    expect(evaluations.find(evaluation => evaluation.turn === 3)?.review).toEqual({ issueId: first[3], verdict: 'fair', confirmState: 'pending' })
    expect(await ctx.flywheelStoreIssues.read('helper', first[3] ?? '')).not.toHaveProperty('review')
  })
})

describe('flywheelStore.listEvaluations order and pages', () => {
  test('a page of a filtered list keeps the count and the scores of all that match', async () => {
    const ctx = await hostWithMixedDay()
    const filter: FlywheelTurnFilter = { capabilityId: 'skill-orders' }

    const whole = await listed(ctx, { filter })
    const firstPage = await listed(ctx, { filter, limit: 3 })
    const lastPage = await listed(ctx, { filter, limit: 3, offset: 9 })
    const beyond = await listed(ctx, { filter, limit: 3, offset: 12 })

    expect(whole).toEqual({ turns: ['unverified/1', 'answered/1', 'good/1', 'low/1', 'asking/1', 'lost/1', 'demand/1', 'limit/1', 'rejected/1'], total: 9, scored: 8, scoreSum: 18.1 })
    expect(firstPage).toEqual({ ...whole, turns: whole.turns.slice(0, 3) })
    expect(lastPage).toEqual({ ...whole, turns: [] })
    expect(beyond).toEqual({ ...whole, turns: [] })
  })

  test('orders by score with the turns that have no counting score last, with and without a filter', async () => {
    const ctx = await hostWithMixedDay()
    const lowestFirst = ['limit/1', 'asking/1', 'lost/1', 'demand/1', 'low/1', 'good/1', 'answered/1', 'rejected/1', 'unverified/1']

    const filtered = await listed(ctx, { filter: { capabilityId: 'skill-orders' }, order: 'score' })
    const unfiltered = await ctx.flywheelStore.listEvaluations({ agentId: 'helper', capabilityId: 'skill-orders', since: MORNING, order: 'score', limit: 4 })

    expect(filtered.turns).toEqual(lowestFirst)
    expect(unfiltered.evaluations.map(evaluation => `${evaluation.sessionId}/${String(evaluation.turn)}`)).toEqual(lowestFirst.slice(0, 4))
    expect(unfiltered).toMatchObject({ total: 9, scored: 8, scoreSum: 18.1 })
  })

  test('a filter narrows the query\'s own fields further, and reads the long text of the page', async () => {
    const ctx = await hostWithMixedDay()
    await recordInsightTurns(ctx, [{ sessionId: 'answered', turn: 3, askedAt: morningPlus(-1), capability: 'Refunds', score: 5 }])

    const inSession = await listed(ctx, { filter: { capabilityId: 'skill-refunds' }, sessionId: 'answered' })
    const fairOnes = await listed(ctx, { filter: { capabilityId: 'skill-refunds' }, verdicts: ['fair'] })
    const sinceTheLastMinute = await listed(ctx, { filter: { quality: 'low' }, since: morningPlus(0, 13) })
    const bothDays = await ctx.flywheelStore.listEvaluations({ agentId: 'helper', days: { fromDay: YESTERDAY, toDay: TODAY }, filter: { capabilityId: 'skill-refunds' }, sessionId: 'answered', limit: 10, withEvidence: true })

    expect(inSession.turns).toEqual(['answered/2'])
    expect(fairOnes.turns).toEqual([])
    expect(sinceTheLastMinute.turns).toEqual([])
    expect(bothDays.evaluations.map(evaluation => [evaluation.turn, evaluation.evidence?.questionExcerpt])).toEqual([[2, 'question of answered turn 2'], [3, 'question of answered turn 3']])
  })

  test('a span of days alone lists the days\' turns, and a filter without a span is refused', async () => {
    const ctx = await hostWithMixedDay()
    await recordInsightTurns(ctx, [{ sessionId: 'earlier', turn: 1, askedAt: morningPlus(-1), score: 2 }])

    expect(await listed(ctx, { days: { fromDay: YESTERDAY, toDay: YESTERDAY } })).toEqual({ turns: ['earlier/1'], total: 1, scored: 1, scoreSum: 2 })
    expect((await listed(ctx, { days: { fromDay: YESTERDAY, toDay: TODAY } })).total).toBe(MIXED_DAY.length + 1)
    await expect(ctx.flywheelStore.listEvaluations({ agentId: 'helper', filter: { quality: 'low' }, limit: 10 })).rejects.toThrow('a listing with `filter` needs `days`')
  })

  test('lists nothing for a span without a judged turn, and never a turn of another agent', async () => {
    const ctx = await hostWithMixedDay()
    await runOnFlywheelTables(ctx, `update flywheel_turn_evaluations set agent_id = 'other' where session_id = 'good'`)

    expect(await listed(ctx, { filter: { stage: 'delivered' }, days: { fromDay: YESTERDAY, toDay: YESTERDAY } })).toEqual({ turns: [], total: 0, scored: 0, scoreSum: 0 })
    expect((await listed(ctx, { filter: { search: 'good' } })).turns).toEqual([])
    expect((await listed(ctx, { filter: { quality: 'high' } })).turns).not.toContain('good/1')
  })
})
