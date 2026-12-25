import { expect, test } from 'vitest'
import type { StudioFlywheelAgent } from '@lyteboat/contracts/studio-flywheel'
import { studioInsightLandingAgentId, studioInsightPath, studioInsightTabOf } from '../src/client/studio-insight-workspace.ts'

function agentOf(agentId: string): StudioFlywheelAgent {
  return { agentId, name: agentId, evaluationEnabled: true, ready: true, served: true, monitoringPaused: false }
}

test('the landing opens the agent the user last had open when the flywheel knows it', () => {
  expect(studioInsightLandingAgentId([agentOf('alpha'), agentOf('beta')], 'beta')).toBe('beta')
})

test('the landing opens the first agent the flywheel knows when the user\'s last agent is not one of them, or there is none', () => {
  expect(studioInsightLandingAgentId([agentOf('alpha'), agentOf('beta')], 'gamma')).toBe('alpha')
  expect(studioInsightLandingAgentId([agentOf('alpha'), agentOf('beta')], null)).toBe('alpha')
})

test('the landing opens no agent when the flywheel knows none', () => {
  expect(studioInsightLandingAgentId([], 'alpha')).toBeNull()
})

test('a tab\'s path escapes the agent and keeps the query, and a path segment names a tab only when it is one', () => {
  expect(studioInsightPath('a/b', 'radar', '?day=2026-12-14')).toBe('/business/a%2Fb/radar?day=2026-12-14')
  expect(studioInsightPath('helpdesk', 'overview')).toBe('/business/helpdesk/overview')
  expect(studioInsightTabOf('report')).toBe('report')
  expect(studioInsightTabOf('turns')).toBeNull()
  expect(studioInsightTabOf(undefined)).toBeNull()
})
