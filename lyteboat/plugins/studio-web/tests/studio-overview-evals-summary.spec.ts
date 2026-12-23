import { describe, expect, test } from 'vitest'
import { studioOverviewEvals } from '../src/client/studio-overview-evals-summary.ts'

const agentName = (agentId: string): string => `「${agentId}」`

describe('the evals on the overview', () => {
  test('show the latest run at the port and lead to the agent with the most cases', () => {
    const { port, output } = studioOverviewEvals({
      agents: [{ agentId: 'order desk', caseCount: 1200 }, { agentId: 'guide', caseCount: 34 }],
      latestRun: { runId: 'r1', agentId: 'guide', passedCases: 30, totalCases: 34 },
    }, agentName)

    expect(port).toEqual({ value: '30 / 34', text: '最近一次通过', to: '/evals/guide/runs' })
    expect(output).toEqual({ value: '1,234', text: '条用例', note: null, to: '/evals/order%20desk/datasets' })
  })

  test('name the one agent without cases, and count several', () => {
    const noteOf = (caseCounts: number[]): string | null => studioOverviewEvals({
      agents: caseCounts.map((caseCount, index) => ({ agentId: `a${String(index)}`, caseCount })),
    }, agentName).output.note

    expect(noteOf([3, 0])).toBe('「a1」还没有用例')
    expect(noteOf([3, 0, 0])).toBe('2 个智能体还没有用例')
    expect(noteOf([0, 0])).toBeNull()
  })

  test('without a run or a case both lead to the evals', () => {
    const { port, output } = studioOverviewEvals({ agents: [] }, agentName)

    expect(port).toEqual({ value: null, text: '还没跑过', to: '/evals' })
    expect(output).toEqual({ value: '0', text: '条用例', note: null, to: '/evals' })
  })
})
