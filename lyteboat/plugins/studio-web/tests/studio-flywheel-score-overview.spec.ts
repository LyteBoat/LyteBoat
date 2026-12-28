import { describe, expect, test } from 'vitest'
import type { StudioFlywheelFleetSummary } from '@lyteboat/contracts/studio-flywheel'
import type { FlywheelIssueFlow } from '@lyteboat/contracts/flywheel'
import {
  studioFlywheelBacklogDays,
  studioFlywheelBacklogs,
  studioFlywheelBacklogTone,
  studioFlywheelFleetPath,
  studioFlywheelInsightStop,
  studioFlywheelIssuesStop,
} from '../src/client/studio-flywheel-score-overview.ts'

const DAYS = '?day=2026-12-21&from=2026-12-15'

type FleetScores = StudioFlywheelFleetSummary['agents'][number]

const judgedAgent = (agentId: string, counts: Partial<Omit<FleetScores, 'agentId' | 'skills'>> = {}): FleetScores => ({
  agentId, turnCount: 0, scoreSum: 0, scoredCount: 0, lowCount: 0, newDemandCount: 0, skills: [], evaluationEnabled: true, issues: null, ...counts,
})
const stopOf = (userCount: number, ...agents: FleetScores[]) => studioFlywheelInsightStop({ fromDay: '2026-12-15', toDay: '2026-12-21', userCount, agents }, DAYS)

describe('the 业务洞察 port on the overview', () => {
  test('shows the mean score over all agents and leads to the agent with the most judged turns', () => {
    const { port } = stopOf(
      40,
      judgedAgent('guide', { turnCount: 30, scoredCount: 20, scoreSum: 90 }),
      judgedAgent('order desk', { turnCount: 1300, scoredCount: 1180, scoreSum: 4590 }),
    )

    expect(port).toEqual({ value: '3.9', text: '均分，满分 5', to: `/business/order%20desk/overview${DAYS}` })
  })

  test('says so when no turn has a score yet', () => {
    expect(stopOf(2, judgedAgent('guide', { turnCount: 3 })).port).toEqual({ value: null, text: '还没评分', to: `/business/guide/overview${DAYS}` })
    expect(stopOf(0).port).toEqual({ value: null, text: '还没评分', to: '/business' })
  })

  test('says the flywheel is off when every agent\'s scoring is, whatever was scored before', () => {
    const off = { turnCount: 9, scoredCount: 9, scoreSum: 40, newDemandCount: 2, evaluationEnabled: false }

    expect(stopOf(4, judgedAgent('guide', off), judgedAgent('desk', off))).toEqual({
      port: { value: null, text: '飞轮已关闭', to: '/business' },
      output: { value: null, text: '飞轮已关闭', note: null, to: '/business' },
    })
    expect(stopOf(4, judgedAgent('guide', off), judgedAgent('desk', { ...off, evaluationEnabled: true })).port.value).toBe('4.4')
  })
})

describe('the 业务洞察 output box on the overview', () => {
  test('counts the new-demand turns of all agents, names the users, and leads to the agent with the most', () => {
    const { output } = stopOf(
      1234,
      judgedAgent('guide', { turnCount: 900, newDemandCount: 12 }),
      judgedAgent('order desk', { turnCount: 400, newDemandCount: 1200 }),
    )

    expect(output).toEqual({ value: '1,212', text: '轮新需求', note: '共 1234 个用户', to: `/business/order%20desk/overview${DAYS}` })
  })

  test('is a zero that leads to 业务洞察 itself when the flywheel knows no agent', () => {
    expect(stopOf(0).output).toEqual({ value: '0', text: '轮新需求', note: '共 0 个用户', to: '/business' })
  })
})

describe('where a figure of all agents leads', () => {
  const agents = [judgedAgent('a', { lowCount: 2 }), judgedAgent('b', { lowCount: 5 }), judgedAgent('c', { lowCount: 5 })]

  test('is the tab of the agent that weighs most, the first of equals', () => {
    expect(studioFlywheelFleetPath(agents, 'radar', agent => agent.lowCount, DAYS)).toBe(`/business/b/radar${DAYS}`)
    expect(studioFlywheelFleetPath(agents, 'overview', agent => agent.turnCount, '')).toBe('/business/a/overview')
  })

  test('is the page\'s root without an agent', () => {
    expect(studioFlywheelFleetPath([], 'overview', agent => agent.turnCount, DAYS)).toBe('/business')
  })
})

const issueFlow = (counts: Partial<FlywheelIssueFlow> = {}): FlywheelIssueFlow => ({
  open: 0, confirmed: 0, fixed: 0, awaitingCase: 0, handledInWindow: 0, convertedInWindow: 0, ...counts,
})
const summaryOf = (...agents: FleetScores[]): StudioFlywheelFleetSummary => ({ fromDay: '2026-12-15', toDay: '2026-12-21', userCount: 9, agents })
const OFF = { turnCount: 9, scoredCount: 9, lowCount: 4, evaluationEnabled: false }

describe('the 飞轮 stop on the overview for an editor', () => {
  const summary = summaryOf(
    judgedAgent('guide', { issues: issueFlow({ open: 2, confirmed: 7, fixed: 1 }) }),
    judgedAgent('order desk', { issues: issueFlow({ open: 1300, confirmed: 3, fixed: 4 }) }),
  )

  test('counts the issues waiting to be confirmed at the port and leads to the open issues of the agent with the most', () => {
    expect(studioFlywheelIssuesStop(summary, DAYS).port).toEqual({ value: '1,302', text: '条待确认', to: `/rsi/order%20desk/issues${DAYS}&status=open` })
  })

  test('counts the fixed issues in the output box, notes the confirmed ones, and leads to the agent with the most of both', () => {
    expect(studioFlywheelIssuesStop(summary, DAYS).output).toEqual({ value: '5', text: '条已修复', note: '另有 10 条已确认', to: `/rsi/guide/issues${DAYS}` })
  })

  test('shows zeros when the agents have no issue yet', () => {
    const { port, output } = studioFlywheelIssuesStop(summaryOf(judgedAgent('guide', { lowCount: 6, issues: issueFlow() })), DAYS)

    expect(port).toEqual({ value: '0', text: '条待确认', to: `/rsi/guide/issues${DAYS}&status=open` })
    expect(output).toMatchObject({ value: '0', text: '条已修复', note: '另有 0 条已确认' })
  })
})

describe('the 飞轮 stop on the overview for a viewer', () => {
  test('counts the turns that scored low, in the port and the output box, and leads to the low turns of the agent with the most', () => {
    const stop = studioFlywheelIssuesStop(summaryOf(judgedAgent('guide', { lowCount: 3 }), judgedAgent('desk', { lowCount: 1200 })), DAYS)

    expect(stop.port).toEqual({ value: '1,203', text: '轮低于 3 分', to: `/rsi/desk/turns${DAYS}&quality=low` })
    expect(stop.output).toEqual({ ...stop.port, note: null })
  })

  test('leads to 飞轮 itself when the flywheel knows no agent', () => {
    expect(studioFlywheelIssuesStop(summaryOf(), DAYS).port).toEqual({ value: '0', text: '轮低于 3 分', to: '/rsi' })
  })
})

describe('the 飞轮 stop on the overview with every agent\'s scoring off', () => {
  test('says the flywheel is off, whoever looks and whatever waits', () => {
    const quiet = { port: { value: null, text: '飞轮已关闭', to: '/rsi' }, output: { value: null, text: '飞轮已关闭', note: null, to: '/rsi' } }

    expect(studioFlywheelIssuesStop(summaryOf(judgedAgent('guide', OFF), judgedAgent('desk', OFF)), DAYS)).toEqual(quiet)
    expect(studioFlywheelIssuesStop(summaryOf(judgedAgent('guide', { ...OFF, issues: issueFlow({ open: 5 }) })), DAYS)).toEqual(quiet)
  })

  test('still counts when one agent\'s scoring is on', () => {
    const stop = studioFlywheelIssuesStop(summaryOf(judgedAgent('guide', OFF), judgedAgent('desk', { lowCount: 2 })), DAYS)

    expect(stop.port).toMatchObject({ value: '6', text: '轮低于 3 分' })
  })
})

describe('the issues waiting on the overview', () => {
  const summary = summaryOf(
    judgedAgent('guide', { issues: issueFlow({ open: 4, awaitingCase: 1, handledInWindow: 2, convertedInWindow: 3 }) }),
    judgedAgent('desk', { issues: issueFlow({ open: 1, awaitingCase: 6, handledInWindow: 0, convertedInWindow: 0 }) }),
  )

  test('are those to confirm, on the way into 飞轮, and those to turn into eval cases, on the way into 评测', () => {
    expect(studioFlywheelBacklogs(summary, DAYS)).toEqual([
      { into: 'flywheel', waiting: 5, moved: 2, waitingText: '5 条待确认', waitingTo: `/rsi/guide/issues${DAYS}&status=open` },
      { into: 'evals', waiting: 7, moved: 3, waitingText: '7 条等着转用例', waitingTo: `/rsi/desk/issues${DAYS}&status=confirmed`, movedText: '3 条转成用例' },
    ])
  })

  test('count what moved on in the other days when given, and keep the texts and links of the days shown', () => {
    const recent = summaryOf(judgedAgent('guide', { issues: issueFlow({ open: 90, handledInWindow: 0, convertedInWindow: 8 }) }))

    const [intoFlywheel, intoEvals] = studioFlywheelBacklogs(summary, DAYS, recent)

    expect(intoFlywheel).toMatchObject({ waiting: 5, moved: 0, waitingText: '5 条待确认' })
    expect(intoEvals).toMatchObject({ waiting: 7, moved: 8, movedText: '3 条转成用例' })
  })

  test('are none for a viewer, with every agent\'s scoring off, and without an agent', () => {
    expect(studioFlywheelBacklogs(summaryOf(judgedAgent('guide', { lowCount: 3 })), DAYS)).toEqual([])
    expect(studioFlywheelBacklogs(summaryOf(judgedAgent('guide', { ...OFF, issues: issueFlow({ open: 5 }) })), DAYS)).toEqual([])
    expect(studioFlywheelBacklogs(summaryOf(), DAYS)).toEqual([])
  })

  test('color the river clear when nothing waits, slow when some moved on, and stuck when none did', () => {
    const [intoFlywheel, intoEvals] = studioFlywheelBacklogs(summaryOf(judgedAgent('guide', { issues: issueFlow({ open: 4, handledInWindow: 1, awaitingCase: 2 }) })), DAYS)

    expect(studioFlywheelBacklogTone(intoFlywheel)).toBe('slow')
    expect(studioFlywheelBacklogTone(intoEvals)).toBe('stuck')
    expect(studioFlywheelBacklogTone(studioFlywheelBacklogs(summaryOf(judgedAgent('guide', { issues: issueFlow({ handledInWindow: 3 }) })), DAYS)[0])).toBe('clear')
    expect(studioFlywheelBacklogTone(undefined)).toBe('clear')
  })
})

describe('the days the waiting issues\' movement is counted over', () => {
  const editors = summaryOf(judgedAgent('guide', { issues: issueFlow() }))
  const shown = { fromDay: '2026-12-01', toDay: '2026-12-10' }

  test('are the last seven up to today when the overview shows other days', () => {
    expect(studioFlywheelBacklogDays(editors, shown, '2026-12-28')).toEqual({ fromDay: '2026-12-22', toDay: '2026-12-28' })
  })

  test('are not read again when the overview shows those very days', () => {
    expect(studioFlywheelBacklogDays(editors, { fromDay: '2026-12-22', toDay: '2026-12-28' }, '2026-12-28')).toBeNull()
  })

  test('are not read for a viewer, whose figures carry no issues', () => {
    expect(studioFlywheelBacklogDays(summaryOf(judgedAgent('guide', { lowCount: 3 })), shown, '2026-12-28')).toBeNull()
    expect(studioFlywheelBacklogDays(summaryOf(), shown, '2026-12-28')).toBeNull()
  })
})
