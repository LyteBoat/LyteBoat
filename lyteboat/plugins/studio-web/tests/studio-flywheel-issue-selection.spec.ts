import { describe, expect, test } from 'vitest'
import type { FlywheelIssueStatus } from '@lyteboat/contracts/flywheel'
import { studioFlywheelIssueBatchActions, studioFlywheelIssueBatchHint, type StudioFlywheelIssueBatchAction } from '../src/client/studio-flywheel-issue-selection.ts'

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
    expect(studioFlywheelIssueBatchActions([status])).toEqual(actions)
    expect(studioFlywheelIssueBatchActions([status, status, status])).toEqual(actions)
  })

  test('are only the ones every status allows when the selection mixes statuses', () => {
    expect(studioFlywheelIssueBatchActions(['confirmed', 'reopened'])).toEqual(['convert', 'fix'])
    expect(studioFlywheelIssueBatchActions(['confirmed', 'converted', 'reopened'])).toEqual(['fix'])
    expect(studioFlywheelIssueBatchActions(['fixed', 'verified'])).toEqual(['reopen'])
  })

  test('are none when the selected statuses share no action', () => {
    expect(studioFlywheelIssueBatchActions(['confirmed', 'fixed'])).toEqual([])
    expect(studioFlywheelIssueBatchActions(['dismissed', 'confirmed'])).toEqual([])
    expect(studioFlywheelIssueBatchActions(['open', 'confirmed'])).toEqual([])
  })

  test('are none when nothing is selected', () => {
    expect(studioFlywheelIssueBatchActions([])).toEqual([])
  })
})

describe('the batch bar\'s hint', () => {
  test('is absent when the selection allows an action and when nothing is selected', () => {
    expect(studioFlywheelIssueBatchHint(['confirmed', 'reopened'])).toBeNull()
    expect(studioFlywheelIssueBatchHint(['dismissed'])).toBeNull()
    expect(studioFlywheelIssueBatchHint([])).toBeNull()
  })

  test('sends the person to each issue when every selected one waits to be confirmed', () => {
    expect(studioFlywheelIssueBatchHint(['open', 'open'])).toBe('待确认的问题要逐条点开确认')
  })

  test('says the statuses differ when the selection shares no action', () => {
    expect(studioFlywheelIssueBatchHint(['open', 'fixed'])).toBe('选中的问题状态不同，没有能一起做的操作')
    expect(studioFlywheelIssueBatchHint(['confirmed', 'verified'])).toBe('选中的问题状态不同，没有能一起做的操作')
  })
})
