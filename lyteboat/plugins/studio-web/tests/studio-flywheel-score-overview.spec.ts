import { describe, expect, test } from 'vitest'
import type { StudioFlywheelFleetSummary } from '@lyteboat/contracts/studio-flywheel'
import { studioFlywheelFleetPath, studioFlywheelInsightStop } from '../src/client/studio-flywheel-score-overview.ts'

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
