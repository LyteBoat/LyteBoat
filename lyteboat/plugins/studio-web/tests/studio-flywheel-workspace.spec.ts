import { expect, test } from 'vitest'
import {
  STUDIO_FLYWHEEL_PATH, STUDIO_FLYWHEEL_TABS, studioFlywheelDaysSearch, studioFlywheelIssuesPath, studioFlywheelPath, studioFlywheelTabOf, studioFlywheelTabsFor,
  studioFlywheelTurnFilterQuery, studioFlywheelTurnsPath,
} from '../src/client/studio-flywheel-workspace.ts'

test('the page lists 对话明细 for a viewer, and 深度评审 and 问题 as well for an editor', () => {
  expect(studioFlywheelTabsFor(false).map(tab => tab.label)).toEqual(['对话明细'])
  expect(studioFlywheelTabsFor(true).map(tab => tab.id)).toEqual(['turns', 'reviews', 'issues'])
  expect(STUDIO_FLYWHEEL_TABS.filter(tab => tab.undated).map(tab => tab.id)).toEqual(['reviews', 'issues'])
})

test('a path segment shows its tab when the user may see it, and 对话明细 when it names none or one for editors only', () => {
  expect(studioFlywheelTabOf('issues', true)).toBe('issues')
  expect(studioFlywheelTabOf('issues', false)).toBe('turns')
  expect(studioFlywheelTabOf('reviews', false)).toBe('turns')
  expect(studioFlywheelTabOf('turns', false)).toBe('turns')
  expect(studioFlywheelTabOf(undefined, true)).toBe('turns')
  expect(studioFlywheelTabOf('overview', true)).toBe('turns')
})

test('a tab\'s path is under /rsi with the agent encoded and the query kept', () => {
  expect(STUDIO_FLYWHEEL_PATH).toBe('/rsi')
  expect(studioFlywheelPath('help desk', 'reviews')).toBe('/rsi/help%20desk/reviews')
  expect(studioFlywheelPath('helpdesk', 'turns', '?day=2026-12-21')).toBe('/rsi/helpdesk/turns?day=2026-12-21')
})

test('a turn filter is written with each condition under its own name, a flag as 1, and a blank search left out', () => {
  expect(studioFlywheelTurnFilterQuery({ capabilityId: 'record-lookup', stage: 'low_score', contextLoss: true, review: 'pending', search: '记录' }))
    .toEqual({ capabilityId: 'record-lookup', stage: 'low_score', contextLoss: '1', review: 'pending', search: '记录' })
  expect(studioFlywheelTurnFilterQuery({ search: '  ' })).toEqual({})
  expect(studioFlywheelTurnFilterQuery({})).toEqual({})
})

test('a link into 对话明细 carries the days and the filter, a single day without from', () => {
  expect(studioFlywheelTurnsPath('helpdesk', { fromDay: '2026-12-21', toDay: '2026-12-21' }, { quality: 'low' })).toBe('/rsi/helpdesk/turns?quality=low&day=2026-12-21')
  expect(studioFlywheelTurnsPath('helpdesk', { fromDay: '2026-12-15', toDay: '2026-12-21' }, { anomaly: 'tool_error', handoff: true }))
    .toBe('/rsi/helpdesk/turns?anomaly=tool_error&handoff=1&day=2026-12-21&from=2026-12-15')
  expect(studioFlywheelTurnsPath('helpdesk', { fromDay: '2026-12-21', toDay: '2026-12-21' })).toBe('/rsi/helpdesk/turns?day=2026-12-21')
})

test('a link into 问题 names its status segment when it has one, and keeps the days when it is given them', () => {
  expect(studioFlywheelIssuesPath('helpdesk')).toBe('/rsi/helpdesk/issues')
  expect(studioFlywheelIssuesPath('helpdesk', 'open')).toBe('/rsi/helpdesk/issues?status=open')
  expect(studioFlywheelIssuesPath('helpdesk', undefined, { fromDay: '2026-12-15', toDay: '2026-12-21' })).toBe('/rsi/helpdesk/issues?day=2026-12-21&from=2026-12-15')
})

test('a link to another tab or agent keeps the days of 对话明细\'s query and drops its conditions', () => {
  expect(studioFlywheelDaysSearch('?quality=low&day=2026-12-21&from=2026-12-15&search=x')).toBe('?day=2026-12-21&from=2026-12-15')
  expect(studioFlywheelDaysSearch('?status=open')).toBe('')
  expect(studioFlywheelDaysSearch('')).toBe('')
})
