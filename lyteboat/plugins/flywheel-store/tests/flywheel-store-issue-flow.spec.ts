/**
 * The issues the fleet summary counts for each agent: how many stand open,
 * confirmed, and fixed, how many wait for an eval case, and what was handled
 * and converted inside the span's days.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelTurnReview } from '@lyteboat/contracts/flywheel'
import { DAY_MS, MINUTE_MS, MORNING, claimReviewJob, flywheelDatabaseFile, mountFlywheelStore, runOnFlywheelTables, sampleReviewCreation, sampleReviewJudging, syncHelper } from './fixtures/flywheel-store-host.ts'
import { TODAY, TOMORROW, YESTERDAY, recordInsightTurns } from './fixtures/insight-turns.ts'

const HOUR_MS = 60 * MINUTE_MS
const noIssues = { open: 0, confirmed: 0, fixed: 0, awaitingCase: 0, handledInWindow: 0, convertedInWindow: 0 }

/** Start a review of an agent's session `s1`, one turn per review given, and judge each turn. */
async function judgedIssueIds(ctx: Context, agentId: string, reviews: Partial<FlywheelTurnReview>[]): Promise<string[]> {
  const { turns } = await ctx.flywheelStoreReviews.create(sampleReviewCreation(reviews.map((_, index) => index + 1), { agentId }), MORNING)
  for (const _ of turns) {
    const claim = await claimReviewJob(ctx)
    const { target } = claim.job
    if (target.kind !== 'review') throw new Error('claimed a job that is no review job')
    await ctx.flywheelStoreReviews.recordTurn(claim, { kind: 'judged', judging: sampleReviewJudging(reviews[target.turn - 1]) }, MORNING + MINUTE_MS)
  }
  return turns.map(issue => issue.id)
}

async function issuesByAgent(ctx: Context, fromDay: string, toDay: string): Promise<Record<string, unknown>> {
  const fleet = await ctx.flywheelStoreInsight.fleetSummary({ fromDay, toDay })
  return Object.fromEntries(fleet.agents.map(agent => [agent.agentId, agent.issues]))
}

describe('flywheelStoreInsight.fleetSummary issues', () => {
  test('counts each agent\'s issues by where they stand, and leaves out dismissed turns and turns judged good', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await syncHelper(ctx, 'aide')
    await recordInsightTurns(ctx, [{ sessionId: 's1', turn: 1 }])
    await recordInsightTurns(ctx, [{ sessionId: 's1', turn: 1 }], 'aide')
    // The first turn of each agent stays open; helper's second is judged good and is no issue.
    const [, , dismissed, confirmed, converted, fixed, verified, reopened] = await judgedIssueIds(ctx, 'helper', [{}, { verdict: 'good' }, {}, { verdict: 'fair' }, {}, {}, { verdict: 'uncertain' }, {}])
    const [, aideConfirmed] = await judgedIssueIds(ctx, 'aide', [{ verdict: 'uncertain' }, {}])
    const decide = (agentId: string, issueId: string | undefined, state: 'confirmed' | 'rejected') => ctx.flywheelStoreIssues.confirm({ agentId, issueId: issueId ?? '', state, actor: 'ann' }, MORNING + HOUR_MS)
    await decide('helper', dismissed, 'rejected')
    for (const issueId of [confirmed, converted, fixed, verified, reopened]) await decide('helper', issueId, 'confirmed')
    await decide('aide', aideConfirmed, 'confirmed')
    await runOnFlywheelTables(ctx, `update flywheel_issues set status = 'converted', case_id = 'flywheel-1', converted_at = ${String(MORNING + 2 * HOUR_MS)} where id = '${converted ?? ''}'`)
    await runOnFlywheelTables(ctx, `update flywheel_issues set status = 'fixed', fixed_at = ${String(MORNING + 2 * HOUR_MS)} where id = '${fixed ?? ''}'`)
    await runOnFlywheelTables(ctx, `update flywheel_issues set status = 'verified', fixed_at = ${String(MORNING + 2 * HOUR_MS)} where id = '${verified ?? ''}'`)
    await runOnFlywheelTables(ctx, `update flywheel_issues set status = 'reopened', case_id = 'flywheel-2', converted_at = ${String(MORNING - DAY_MS)}, fixed_at = ${String(MORNING - DAY_MS)} where id = '${reopened ?? ''}'`)

    const issues = await issuesByAgent(ctx, TODAY, TODAY)

    expect(issues).toEqual({
      aide: { ...noIssues, open: 1, confirmed: 1, awaitingCase: 1, handledInWindow: 1 },
      helper: { open: 1, confirmed: 1, fixed: 2, awaitingCase: 1, handledInWindow: 5, convertedInWindow: 1 },
    })
  })

  test('counts what was confirmed, fixed, and converted from the first moment of the span\'s first day to the last moment of its last', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await recordInsightTurns(ctx, [{ sessionId: 's1', turn: 1 }])
    const [atDayStart, beforeDayStart, atNextDayStart] = await judgedIssueIds(ctx, 'helper', [{}, {}, {}])
    // 2026-03-10 in Asia/Shanghai starts 9 hours before MORNING and ends 15 hours after it.
    const dayStart = MORNING - 9 * HOUR_MS
    const handle = async (issueId: string | undefined, at: number): Promise<void> => {
      await ctx.flywheelStoreIssues.confirm({ agentId: 'helper', issueId: issueId ?? '', state: 'confirmed', actor: 'ann' }, at)
      await runOnFlywheelTables(ctx, `update flywheel_issues set status = 'converted', case_id = 'flywheel-case', converted_at = ${String(at)} where id = '${issueId ?? ''}'`)
    }
    await handle(atDayStart, dayStart)
    await handle(beforeDayStart, dayStart - 1)
    await handle(atNextDayStart, dayStart + DAY_MS)

    const flowOf = async (fromDay: string, toDay: string) => {
      const { handledInWindow, convertedInWindow } = (await ctx.flywheelStoreInsight.fleetSummary({ fromDay, toDay })).agents[0]?.issues ?? noIssues
      return [handledInWindow, convertedInWindow]
    }

    expect(await flowOf(TODAY, TODAY)).toEqual([1, 1])
    expect(await flowOf(YESTERDAY, YESTERDAY)).toEqual([1, 1])
    expect(await flowOf(YESTERDAY, TOMORROW)).toEqual([3, 3])
  })

  test('lists an agent that has an issue and no judged turn in the span, and gives an agent without issues zeros', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await syncHelper(ctx, 'aide')
    await syncHelper(ctx, 'idle')
    await recordInsightTurns(ctx, [{ sessionId: 's1', turn: 1 }], 'aide')
    await judgedIssueIds(ctx, 'helper', [{}])

    const fleet = await ctx.flywheelStoreInsight.fleetSummary({ fromDay: TODAY, toDay: TODAY })

    expect(fleet.agents.map(agent => [agent.agentId, agent.turnCount, agent.issues])).toEqual([
      ['aide', 1, noIssues],
      ['helper', 0, { ...noIssues, open: 1 }],
    ])
  })
})
