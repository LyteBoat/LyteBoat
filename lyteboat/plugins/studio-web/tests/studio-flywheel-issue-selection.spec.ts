import { describe, expect, test } from 'vitest'
import type { FlywheelIssueStatus } from '@lyteboat/contracts/flywheel'
import { studioFlywheelIssueBatchActions, studioFlywheelIssueBatchHint, type StudioFlywheelIssueBatchAction } from '../src/client/studio-flywheel-issue-selection.ts'
import { STUDIO_FLYWHEEL_CASES_WRITTEN_MAX } from '../src/client/studio-flywheel-labels.ts'

const selected = (...statuses: FlywheelIssueStatus[]): { status: FlywheelIssueStatus }[] => statuses.map(status => ({ status }))

describe('the batch actions a selection of issues allows', () => {
  const allowed: [FlywheelIssueStatus, StudioFlywheelIssueBatchAction[]][] = [
    ['open', []],
    ['confirmed', ['convert', 'fix']],
    ['converted', ['fix']],
    ['fixed', ['recheck', 'verify', 'reopen']],
    ['verified', ['reopen']],
    ['reopened', ['convert', 'fix']],
    ['dismissed', ['restore']],
  ]

  test.each(allowed)('are those of the status when every selected issue is %s', (status, actions) => {
    expect(studioFlywheelIssueBatchActions(selected(status))).toEqual(actions)
    expect(studioFlywheelIssueBatchActions(selected(status, status, status))).toEqual(actions)
  })

  test('are only the ones every status allows when the selection mixes statuses', () => {
    expect(studioFlywheelIssueBatchActions(selected('confirmed', 'reopened'))).toEqual(['convert', 'fix'])
    expect(studioFlywheelIssueBatchActions(selected('confirmed', 'converted', 'reopened'))).toEqual(['fix'])
    expect(studioFlywheelIssueBatchActions(selected('fixed', 'verified'))).toEqual(['reopen'])
  })

  test('are none when the selected statuses share no action', () => {
    expect(studioFlywheelIssueBatchActions(selected('confirmed', 'fixed'))).toEqual([])
    expect(studioFlywheelIssueBatchActions(selected('dismissed', 'confirmed'))).toEqual([])
    expect(studioFlywheelIssueBatchActions(selected('open', 'confirmed'))).toEqual([])
  })

  test('are none when nothing is selected', () => {
    expect(studioFlywheelIssueBatchActions(selected())).toEqual([])
  })
})

describe('the batch bar\'s hint', () => {
  test('is absent when the selection allows an action and when nothing is selected', () => {
    expect(studioFlywheelIssueBatchHint(selected('confirmed', 'reopened'))).toBeNull()
    expect(studioFlywheelIssueBatchHint(selected('dismissed'))).toBeNull()
    expect(studioFlywheelIssueBatchHint(selected())).toBeNull()
  })

  test('sends the person to each issue when every selected one waits to be confirmed', () => {
    expect(studioFlywheelIssueBatchHint(selected('open', 'open'))).toBe('待确认的问题要逐条点开确认')
  })

  test('says the statuses differ when the selection shares no action', () => {
    expect(studioFlywheelIssueBatchHint(selected('open', 'fixed'))).toBe('选中的问题状态不同，没有能一起做的操作')
    expect(studioFlywheelIssueBatchHint(selected('confirmed', 'verified'))).toBe('选中的问题状态不同，没有能一起做的操作')
  })
})

describe('turning a selection into eval cases', () => {
  test('is not offered when a selected issue already has its case, and the bar says an issue gets one', () => {
    const recurredWithCase = [{ status: 'confirmed' as const }, { status: 'reopened' as const, caseId: 'flywheel-aaedb8de82b8' }]

    expect(studioFlywheelIssueBatchActions(recurredWithCase)).toEqual(['fix'])
    expect(studioFlywheelIssueBatchHint(recurredWithCase)).toBe('选中的问题里有已经转过用例的，一条问题只转一次')
  })

  test('is offered for as many issues as one save writes, and for one more the bar names the limit instead', () => {
    const most = Array.from({ length: STUDIO_FLYWHEEL_CASES_WRITTEN_MAX }, () => ({ status: 'confirmed' as const }))
    const oneMore = [...most, { status: 'reopened' as const }]

    expect(studioFlywheelIssueBatchActions(most)).toEqual(['convert', 'fix'])
    expect(studioFlywheelIssueBatchHint(most)).toBeNull()
    expect(studioFlywheelIssueBatchActions(oneMore)).toEqual(['fix'])
    expect(studioFlywheelIssueBatchHint(oneMore)).toBe('一次最多转 50 条评测用例')
  })

  test('is not what the hint is about when a status does not allow a case anyway', () => {
    const fixedWithCase = [{ status: 'fixed' as const, caseId: 'flywheel-aaedb8de82b8' }, { status: 'confirmed' as const }]

    expect(studioFlywheelIssueBatchActions(fixedWithCase)).toEqual([])
    expect(studioFlywheelIssueBatchHint(fixedWithCase)).toBe('选中的问题状态不同，没有能一起做的操作')
  })
})
