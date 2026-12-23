/**
 * The overview's endpoints over a real listener, on metric files written as
 * serve's recorder writes them: every agent's turns by skill with the tool
 * that keeps failing, one agent's figures by day and by hour in the Studio's
 * time zone, its skills and tools with those it no longer has, its sessions
 * with an errored turn, and the queries they refuse. How a turn counts comes
 * from the mounted session index.
 */
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { LYTEBOAT_TURN_OUTCOME_KINDS, type LyteboatTurnMetric } from '@lyteboat/contracts'
import type { StudioAgentRunOverview, StudioErroredSessionsAnswer, StudioFleetOverview } from '@lyteboat/contracts/studio'
import type { StudioApiConfig } from '@lyteboat/studio-api'
import { storeStudioSession, studioFixture, type StudioFixture } from './studio-fixture.ts'

const HOUR = 3_600_000
const MINUTE = 60_000
/** Midnight of 2026-09-20 in Asia/Shanghai. */
const T = Date.parse('2026-09-20T00:00:00+08:00')
const DAY = 'from=2026-09-20&to=2026-09-20'

type ToolCall = LyteboatTurnMetric['tools'][number]
const ok = (name: string, durationMs = 100): ToolCall => ({ name, durationMs, isError: false })
const failed = (name: string): ToolCall => ({ name, isError: true, errorCode: 'TOOL_FAILED' })
const times = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value)

function metric(startedAt: number, extra: Partial<LyteboatTurnMetric> = {}): LyteboatTurnMetric {
  return {
    agentId: 'ledger', sessionId: 's-1', turn: 1, owner: { kind: 'user', id: 'u-1' }, startedAt, durationMs: 2_000, firstContentMs: 400,
    steps: 1, modelRequests: 1, auxCalls: 0, tools: [], activatedSkills: [], outcome: 'completed', ...extra,
  }
}

interface OverviewFixture {
  studio: StudioFixture
  get<T = unknown>(path: string): Promise<{ status: number; body: T }>
}

/** One file per UTC day, as the recorder names them. */
function writeMetrics(studio: StudioFixture, rows: readonly LyteboatTurnMetric[]): void {
  for (const row of rows) appendFileSync(join(studio.metricsDir, `${new Date(row.startedAt).toISOString().slice(0, 10)}.jsonl`), `${JSON.stringify(row)}\n`)
}

async function overviewFixture(rows: readonly LyteboatTurnMetric[], config: StudioApiConfig = {}): Promise<OverviewFixture> {
  const studio = await studioFixture(config, { workspace: true })
  mkdirSync(studio.metricsDir, { recursive: true })
  writeMetrics(studio, rows)
  const token = await studio.login('vera', 'pw-vera')
  return { studio, get: async <T>(path: string) => await studio.call('GET', path, { token }) as { status: number; body: T } }
}

describe('dashboard/overview', () => {
  it('counts every served agent\'s turns by skill, the busiest first, on the days of the Studio\'s time zone', async () => {
    const { get } = await overviewFixture([
      metric(T - 1, { activeSkill: 'balance-lookup' }),
      metric(T, { activeSkill: 'ledger-help' }),
      metric(T + HOUR, { activeSkill: 'balance-lookup' }),
      metric(T + 2 * HOUR, { activeSkill: 'balance-lookup' }),
      metric(T + 3 * HOUR),
      metric(T + 24 * HOUR - 1, { agentId: 'beta' }),
      metric(T + 24 * HOUR, { agentId: 'beta' }),
      metric(T + HOUR, { agentId: 'ghost' }),
    ])

    const answer = await get<StudioFleetOverview>(`dashboard/overview?${DAY}`)

    expect(answer).toMatchObject({ status: 200 })
    expect(answer.body).toEqual({
      fromDay: '2026-09-20', toDay: '2026-09-20',
      agents: [
        { agentId: 'ledger', turnCount: 4, skills: [{ skillId: 'balance-lookup', turnCount: 2 }, { skillId: null, turnCount: 1 }, { skillId: 'ledger-help', turnCount: 1 }] },
        { agentId: 'beta', turnCount: 1, skills: [{ skillId: null, turnCount: 1 }] },
        { agentId: 'alpha', turnCount: 0, skills: [] },
      ],
    })
  })

  it('names the tool that failed most in a skill\'s turns once it failed five times, the first by name among equals', async () => {
    const { get } = await overviewFixture([
      metric(T, { activeSkill: 'four', tools: times(4, failed('lookup')) }),
      metric(T, { activeSkill: 'five', tools: [ok('lookup'), ...times(3, failed('lookup'))] }),
      metric(T + 1, { activeSkill: 'five', tools: times(2, failed('lookup')) }),
      metric(T, { activeSkill: 'tied', tools: [...times(5, failed('zeta')), ...times(5, failed('alpha')), ...times(20, ok('quiet'))] }),
      metric(T, { activeSkill: 'worse', tools: [...times(5, failed('alpha')), ...times(6, failed('zeta'))] }),
      metric(T, { tools: times(9, failed('lookup')) }),
    ])

    const { body } = await get<StudioFleetOverview>(`dashboard/overview?${DAY}`)

    const skills = body.agents.find(agent => agent.agentId === 'ledger')?.skills ?? []
    expect(Object.fromEntries(skills.map(skill => [String(skill.skillId), skill.toolErrors]))).toEqual({
      four: undefined,
      five: { toolName: 'lookup', callCount: 6, errorCount: 5 },
      tied: { toolName: 'alpha', callCount: 5, errorCount: 5 },
      worse: { toolName: 'zeta', callCount: 6, errorCount: 6 },
      null: undefined,
    })
  })

  it('refuses a range without its days, that is no calendar day, backwards, or longer than 366 days, and a caller without a token', async () => {
    const { studio, get } = await overviewFixture([])
    const refusal = async (query: string): Promise<string> => {
      const { status, body } = await get<{ error: { code: string; message: string } }>(`dashboard/overview?${query}`)
      expect([status, body.error.code]).toEqual([400, 'invalid_request'])
      return body.error.message
    }

    expect(await refusal('to=2026-09-20')).toBe('from must be a day, YYYY-MM-DD')
    expect(await refusal('from=2026-09-20')).toBe('to must be a day, YYYY-MM-DD')
    expect(await refusal('from=2026-02-30&to=2026-03-01')).toBe('from must be a day, YYYY-MM-DD')
    expect(await refusal('from=2026-09-21&to=2026-09-20')).toBe('to must not be before from')
    expect(await refusal('from=2025-01-01&to=2026-01-02')).toBe('the range must not be longer than 366 days')
    expect((await get('dashboard/overview?from=2025-01-01&to=2026-01-01')).status).toBe(200)
    expect((await studio.call('GET', `dashboard/overview?${DAY}`)).status).toBe(401)
  })
})

describe('dashboard/agents/:id/runs', () => {
  it('counts each outcome as errored, unfinished, and intercepted by the one rule, with and without a failed tool', async () => {
    const { get } = await overviewFixture([
      ...LYTEBOAT_TURN_OUTCOME_KINDS.map((outcome, hour) => metric(T + hour * HOUR, { outcome, sessionId: `s-${outcome}` })),
      ...LYTEBOAT_TURN_OUTCOME_KINDS.map((outcome, hour) => metric(T + (hour + 12) * HOUR, { outcome, sessionId: `s-${outcome}`, tools: [ok('ledger_clock'), failed('ledger_clock')] })),
    ])

    const { body } = await get<StudioAgentRunOverview>(`dashboard/agents/ledger/runs?${DAY}`)

    const counted = (offset: number): Record<string, number[]> => Object.fromEntries(LYTEBOAT_TURN_OUTCOME_KINDS.map((outcome, hour) => {
      const { erroredCount = -1, unfinishedCount = -1, interceptedCount = -1 } = body.buckets[hour + offset] ?? {}
      return [outcome, [erroredCount, unfinishedCount, interceptedCount]]
    }))
    expect(counted(0)).toEqual({ completed: [0, 0, 0], tool_stopped: [0, 0, 0], errored: [1, 1, 0], stopped_by_limit: [1, 1, 0], rejected: [0, 0, 1], aborted: [0, 0, 1] })
    expect(counted(12)).toEqual({ completed: [1, 0, 0], tool_stopped: [1, 0, 0], errored: [1, 1, 0], stopped_by_limit: [1, 1, 0], rejected: [1, 0, 1], aborted: [1, 0, 1] })
    expect(body.totals).toMatchObject({ turnCount: 12, erroredCount: 8, unfinishedCount: 4, interceptedCount: 4, sessionCount: 6, erroredSessionCount: 6, userCount: 1 })
  })

  it('buckets one day by hour and several by day, in the Studio\'s time zone', async () => {
    const { get } = await overviewFixture([
      metric(T - 1),
      metric(T),
      metric(T + HOUR - 1, { owner: { kind: 'operator', id: 'u-1' } }),
      metric(T + HOUR, { sessionId: 's-2' }),
      metric(T + 24 * HOUR - 1),
      metric(T + 24 * HOUR),
    ])

    const hours = await get<StudioAgentRunOverview>(`dashboard/agents/ledger/runs?${DAY}`)
    const days = await get<StudioAgentRunOverview>('dashboard/agents/ledger/runs?from=2026-09-19&to=2026-09-21')

    expect(hours.body.bucketUnit).toBe('hour')
    expect(hours.body.buckets).toHaveLength(24)
    expect(hours.body.buckets[0]).toMatchObject({ startedAt: T, endedAt: T + HOUR, turnCount: 2 })
    expect(hours.body.buckets.flatMap((bucket, hour) => bucket.turnCount === 0 ? [] : [hour])).toEqual([0, 1, 23])
    expect(hours.body.totals).toMatchObject({ turnCount: 4, sessionCount: 2, userCount: 2 })
    expect(days.body.bucketUnit).toBe('day')
    expect(days.body.buckets.map(bucket => bucket.turnCount)).toEqual([1, 4, 1])
    expect(days.body.buckets[1]).toMatchObject({ startedAt: T, endedAt: T + 24 * HOUR })
  })

  it.each([
    ['23', '2026-03-08', '2026-03-08T00:00:00-05:00', '2026-03-08T23:59:59-04:00'],
    ['25', '2026-11-01', '2026-11-01T00:00:00-04:00', '2026-11-01T23:59:59-05:00'],
  ])('splits a day of %s hours into as many buckets, its last turn in the last one', async (hours, day, first, last) => {
    const next = Date.parse(last) + 1_000
    const { get } = await overviewFixture([Date.parse(first) - 1, Date.parse(first), Date.parse(last), next].map(startedAt => metric(startedAt)), { timeZone: 'America/New_York' })

    const { body } = await get<StudioAgentRunOverview>(`dashboard/agents/ledger/runs?from=${day}&to=${day}`)

    expect(body.buckets).toHaveLength(Number(hours))
    expect([body.buckets[0]?.turnCount, body.buckets.at(-1)?.turnCount, body.totals.turnCount]).toEqual([1, 1, 2])
    expect(body.buckets.at(-1)?.endedAt).toBe(next)
  })

  it('takes the nearest-rank P95 of durations and of the first content, a turn without content aside', async () => {
    const { get } = await overviewFixture([
      ...Array.from({ length: 20 }, (_, index) => metric(T + index, { durationMs: 10_000 + index, firstContentMs: 100 + index })),
      metric(T + 30, { durationMs: 90_000, firstContentMs: 90_000 }),
      metric(T + HOUR, { durationMs: 700, firstContentMs: 700 }),
    ])

    const { body } = await get<StudioAgentRunOverview>(`dashboard/agents/ledger/runs?${DAY}`)

    expect(body.totals).toMatchObject({ durationP95Ms: 10_019, firstContentP95Ms: 118 })
    expect(body.buckets[1]).toMatchObject({ turnCount: 1, durationP95Ms: 700, firstContentP95Ms: null })
    expect(body.buckets[2]).toMatchObject({ turnCount: 0, durationP95Ms: null, firstContentP95Ms: null })
  })

  it('lists the agent\'s skills and tools, those it no longer has too, the most errors first', async () => {
    const { get } = await overviewFixture([
      metric(T, { activeSkill: 'balance-lookup', tools: [ok('ledger_balance', 100), ok('ledger_balance', 201)] }),
      metric(T, { activeSkill: 'retired-skill', durationMs: 5_000, tools: [failed('retired_tool'), ok('ledger_balance', 300)] }),
      metric(T + HOUR, { outcome: 'errored' }),
    ])

    const { body } = await get<StudioAgentRunOverview>(`dashboard/agents/ledger/runs?${DAY}`)

    const firstTwo = <Row extends object>(row: Row): Row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Array.isArray(value) ? value.slice(0, 2) : value])) as Row
    expect(body.skills.every(skill => skill.turnCounts.length === 24 && skill.erroredCounts.length === 24)).toBe(true)
    expect(body.skills.map(firstTwo)).toEqual([
      { skillId: 'retired-skill', exists: false, turnCounts: [1, 0], erroredCounts: [1, 0], durationP95Ms: 5_000 },
      { skillId: 'balance-lookup', exists: true, turnCounts: [1, 0], erroredCounts: [0, 0], durationP95Ms: 2_000 },
      { skillId: 'ledger-help', exists: true, turnCounts: [0, 0], erroredCounts: [0, 0], durationP95Ms: null },
      { skillId: null, exists: false, turnCounts: [0, 1], erroredCounts: [0, 1], durationP95Ms: 2_000 },
    ])
    expect(body.tools.map(firstTwo)).toEqual([
      { name: 'retired_tool', exists: false, callCounts: [1, 0], errorCounts: [1, 0], averageDurationMs: null },
      { name: 'ledger_balance', exists: true, callCounts: [3, 0], errorCounts: [0, 0], averageDurationMs: 200 },
      { name: 'ledger_clock', exists: true, callCounts: [0, 0], errorCounts: [0, 0], averageDurationMs: null },
    ])
  })

  it('shows a called tool the agent now hides as one it no longer has', async () => {
    const { studio, get } = await overviewFixture([metric(T, { tools: [ok('host_note')] })])
    studio.ctx.tools.register(defineContentToolFixture({ name: 'host_note', description: 'a tool of the host', parameters: {}, execute: async () => [] }))

    const { body } = await get<StudioAgentRunOverview>(`dashboard/agents/ledger/runs?${DAY}`)

    expect(body.tools.map(({ name, exists }) => [name, exists])).toEqual([['host_note', false], ['ledger_balance', true], ['ledger_clock', true]])
  })

  it('answers empty figures without turns, and no skills for an agent that has none', async () => {
    const { get } = await overviewFixture([metric(T, { agentId: 'alpha' })])

    const none = await get<StudioAgentRunOverview>('dashboard/agents/beta/runs?from=2026-09-01&to=2026-09-30')
    const skillless = await get<StudioAgentRunOverview>(`dashboard/agents/alpha/runs?${DAY}`)

    expect(none.body.buckets).toHaveLength(30)
    expect(none.body).toMatchObject({
      totals: { turnCount: 0, erroredCount: 0, unfinishedCount: 0, interceptedCount: 0, durationP95Ms: null, firstContentP95Ms: null, sessionCount: 0, erroredSessionCount: 0, userCount: 0 },
      skills: [], tools: [],
    })
    expect(skillless.body).toMatchObject({ totals: { turnCount: 1 }, skills: [] })
  })

  it('refuses a range longer than 30 days and an agent the catalog does not serve', async () => {
    const { get } = await overviewFixture([])

    expect(await get('dashboard/agents/ledger/runs?from=2026-09-01&to=2026-10-01')).toMatchObject({ status: 400, body: { error: { code: 'invalid_request', message: 'the range must not be longer than 30 days' } } })
    expect(await get('dashboard/agents/ledger/runs?from=2026-09-21&to=2026-09-20')).toMatchObject({ status: 400 })
    expect(await get('dashboard/agents/ledger/runs')).toMatchObject({ status: 400 })
    expect(await get(`dashboard/agents/nobody/runs?${DAY}`)).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
  })
})

describe('the overview\'s figures', () => {
  afterEach(() => { vi.useRealTimers() })

  it('are reused for 30 seconds, for the same agent and range only', async () => {
    const { studio, get } = await overviewFixture([metric(T), metric(T, { agentId: 'alpha' }), metric(T, { agentId: 'alpha' })])
    const turnsOf = async (agentId: string): Promise<number> => (await get<StudioAgentRunOverview>(`dashboard/agents/${agentId}/runs?${DAY}`)).body.totals.turnCount
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })

    const first = [await turnsOf('ledger'), await turnsOf('alpha')]
    writeMetrics(studio, [metric(T + HOUR)])
    vi.advanceTimersByTime(29_999)
    const reused = await turnsOf('ledger')
    vi.advanceTimersByTime(1)
    const afterwards = await turnsOf('ledger')

    expect(first).toEqual([1, 2])
    expect(reused).toBe(1)
    expect(afterwards).toBe(2)
  })
})

describe('dashboard/agents/:id/errored-sessions', () => {
  it('describes each session by its latest errored turn, the latest first, with its question while it is stored', async () => {
    const { studio, get } = await overviewFixture([
      metric(T, { agentId: 'alpha', sessionId: 's-kept', outcome: 'errored' }),
      metric(T + 5 * MINUTE, { agentId: 'alpha', sessionId: 's-kept', turn: 2, tools: [ok('lookup'), failed('quote'), failed('lookup')] }),
      metric(T + 9 * MINUTE, { agentId: 'alpha', sessionId: 's-kept', turn: 3 }),
      metric(T + 7 * MINUTE, { agentId: 'alpha', sessionId: 's-gone', outcome: 'stopped_by_limit', owner: { kind: 'user', id: 'u-2' } }),
      metric(T + 8 * MINUTE, { agentId: 'alpha', sessionId: 's-cancelled', outcome: 'aborted' }),
      metric(T + 24 * HOUR, { agentId: 'alpha', sessionId: 's-tomorrow', outcome: 'errored' }),
    ])
    await storeStudioSession(studio, 's-kept', '为什么没有报价', 'u-1')

    const { status, body } = await get<StudioErroredSessionsAnswer>(`dashboard/agents/alpha/errored-sessions?${DAY}`)

    expect(status).toBe(200)
    expect(body).toEqual({ sessions: [
      { sessionId: 's-gone', owner: { kind: 'user', id: 'u-2' }, erroredAt: T + 7 * MINUTE, unfinished: true },
      { sessionId: 's-kept', owner: { kind: 'user', id: 'u-1' }, question: '为什么没有报价', erroredAt: T + 5 * MINUTE, unfinished: false, failedTool: 'quote' },
    ] })
  })

  it('lists five sessions unless asked for up to fifty, and refuses any other limit', async () => {
    const { get } = await overviewFixture(Array.from({ length: 7 }, (_, index) => metric(T + index, { sessionId: `s-${String(index)}`, outcome: 'errored' })))
    const sessionsOf = async (query: string): Promise<string[]> => (await get<StudioErroredSessionsAnswer>(`dashboard/agents/ledger/errored-sessions?${DAY}${query}`)).body.sessions.map(session => session.sessionId)

    expect(await sessionsOf('')).toEqual(['s-6', 's-5', 's-4', 's-3', 's-2'])
    expect(await sessionsOf('&limit=50')).toHaveLength(7)
    expect(await sessionsOf('&limit=1')).toEqual(['s-6'])
    for (const limit of ['0', '51', 'many']) {
      expect(await get(`dashboard/agents/ledger/errored-sessions?${DAY}&limit=${limit}`)).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    }
    expect((await get(`dashboard/agents/nobody/errored-sessions?${DAY}`)).status).toBe(404)
  })
})
