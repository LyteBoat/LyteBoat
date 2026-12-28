import { expect, test } from 'vitest'
import {
  FLYWHEEL_CONFIRM_STATES, FLYWHEEL_FAILURE_CATEGORIES, FLYWHEEL_ISSUE_ACTION_STATUSES, FLYWHEEL_ISSUE_STATUSES, FLYWHEEL_JOB_KINDS, FLYWHEEL_JOB_STATUSES,
  FLYWHEEL_NEXT_TURN_SIGNALS, FLYWHEEL_REVIEW_STATUSES, FLYWHEEL_TURN_QUALITIES, FLYWHEEL_VERDICTS, type FlywheelIssueAction,
} from '@lyteboat/contracts/flywheel'
import { STUDIO_FLYWHEEL_CASES_LIMIT, STUDIO_FLYWHEEL_ISSUES_LIMIT, STUDIO_FLYWHEEL_JOBS_LIMIT } from '@lyteboat/contracts/studio-flywheel'
import {
  STUDIO_FLYWHEEL_CASES_WRITTEN_MAX, STUDIO_FLYWHEEL_CATEGORY_LABELS, STUDIO_FLYWHEEL_CONFIRM_STATE_LABELS, STUDIO_FLYWHEEL_ISSUES_SHOWN_MAX, STUDIO_FLYWHEEL_ISSUE_STATUSES,
  STUDIO_FLYWHEEL_JOBS_SHOWN_MAX, STUDIO_FLYWHEEL_JOB_KIND_LABELS, STUDIO_FLYWHEEL_JOB_STATUS_LABELS, STUDIO_FLYWHEEL_NEXT_TURN_LABELS, STUDIO_FLYWHEEL_QUALITY_LABELS,
  STUDIO_FLYWHEEL_REVIEW_STATUS_LABELS, STUDIO_FLYWHEEL_REVIEW_VERDICTS, STUDIO_FLYWHEEL_REVIEW_VERDICT_LABELS, isStudioFlywheelIssueActionAllowed, studioFlywheelCategoryLabel,
  studioFlywheelCutListText, studioFlywheelDurationText, studioFlywheelIssueStatusLabel, studioFlywheelIssueStep, studioFlywheelShortId, studioFlywheelTimeText, studioFlywheelTokenText,
} from '../src/client/studio-flywheel-labels.ts'

const sorted = (values: readonly string[]): string[] => [...values].sort()

test('every value the flywheel stores has a label, and no label names a value it does not store', () => {
  expect(sorted(Object.keys(STUDIO_FLYWHEEL_CATEGORY_LABELS))).toEqual(sorted(FLYWHEEL_FAILURE_CATEGORIES))
  expect(sorted(Object.keys(STUDIO_FLYWHEEL_CONFIRM_STATE_LABELS))).toEqual(sorted(FLYWHEEL_CONFIRM_STATES))
  expect(sorted(STUDIO_FLYWHEEL_ISSUE_STATUSES.map(entry => entry.status))).toEqual(sorted(FLYWHEEL_ISSUE_STATUSES))
  expect(sorted(Object.keys(STUDIO_FLYWHEEL_JOB_KIND_LABELS))).toEqual(sorted(FLYWHEEL_JOB_KINDS))
  expect(sorted(Object.keys(STUDIO_FLYWHEEL_JOB_STATUS_LABELS))).toEqual(sorted(FLYWHEEL_JOB_STATUSES))
  expect(sorted(Object.keys(STUDIO_FLYWHEEL_NEXT_TURN_LABELS))).toEqual(sorted(FLYWHEEL_NEXT_TURN_SIGNALS))
  expect(sorted(Object.keys(STUDIO_FLYWHEEL_QUALITY_LABELS))).toEqual(sorted(FLYWHEEL_TURN_QUALITIES))
  expect(sorted(Object.keys(STUDIO_FLYWHEEL_REVIEW_STATUS_LABELS))).toEqual(sorted(FLYWHEEL_REVIEW_STATUSES))
  expect(sorted(STUDIO_FLYWHEEL_REVIEW_VERDICTS)).toEqual(sorted([...FLYWHEEL_VERDICTS, 'unjudged']))
})

test('a review\'s verdicts are listed the worst first, with the turns it did not judge last', () => {
  expect(STUDIO_FLYWHEEL_REVIEW_VERDICTS.map(verdict => STUDIO_FLYWHEEL_REVIEW_VERDICT_LABELS[verdict])).toEqual(['差', '一般', '不确定', '好', '未评'])
})

test('the page allows an action on an issue exactly where the flywheel\'s action table does', () => {
  const allowed = Object.fromEntries(Object.keys(FLYWHEEL_ISSUE_ACTION_STATUSES).map(action => [
    action,
    FLYWHEEL_ISSUE_STATUSES.filter(status => isStudioFlywheelIssueActionAllowed(action as FlywheelIssueAction, status)),
  ]))

  expect(allowed).toEqual(FLYWHEEL_ISSUE_ACTION_STATUSES)
})

test('an issue\'s status has its label and its step of the progress, a recurred or dismissed issue at the start', () => {
  expect(FLYWHEEL_ISSUE_STATUSES.map(studioFlywheelIssueStatusLabel)).toEqual(['待确认', '已确认', '已转用例', '已修复', '已解决', '已复发', '已驳回'])
  expect(FLYWHEEL_ISSUE_STATUSES.map(studioFlywheelIssueStep)).toEqual([0, 1, 2, 3, 4, 0, 0])
})

test('a turn without a failure category is called 未分类', () => {
  expect(studioFlywheelCategoryLabel('admission')).toBe('拦截异常')
  expect(studioFlywheelCategoryLabel(null)).toBe('未分类')
  expect(studioFlywheelCategoryLabel(undefined)).toBe('未分类')
})

test('an id is written by its first eight characters, and a missing one as a dash', () => {
  expect(studioFlywheelShortId('0f3c9a1b7d2e4455')).toBe('#0f3c9a1b')
  expect(studioFlywheelShortId('')).toBe('—')
  expect(studioFlywheelShortId(null)).toBe('—')
})

test('a session id is written by the eight characters after the prefix every session id starts with', () => {
  expect(studioFlywheelShortId('session-4c1d9e77-0a52-4b1e-9d3f-2f6a8c0e1b34')).toBe('#4c1d9e77')
  expect(studioFlywheelShortId('session-ab')).toBe('#ab')
  expect(studioFlywheelShortId('session-4c1d9e77-0a52')).not.toBe(studioFlywheelShortId('session-9b20c3f1-77aa'))
})

test('the page\'s limits are the Studio\'s: the jobs and issues one answer lists, and the cases one save writes', () => {
  expect(STUDIO_FLYWHEEL_JOBS_SHOWN_MAX).toBe(STUDIO_FLYWHEEL_JOBS_LIMIT)
  expect(STUDIO_FLYWHEEL_ISSUES_SHOWN_MAX).toBe(STUDIO_FLYWHEEL_ISSUES_LIMIT)
  expect(STUDIO_FLYWHEEL_CASES_WRITTEN_MAX).toBe(STUDIO_FLYWHEEL_CASES_LIMIT)
})

test('a cut list says how many of its newest rows it shows, and how many matched when that is known', () => {
  expect(studioFlywheelCutListText(200)).toBe('仅显示最近 200 条')
  expect(studioFlywheelCutListText(300, 412)).toBe('共 412 条，仅显示最近 300 条')
})

test('a moment is written as month, day, hour and minute of the browser\'s zone', () => {
  expect(studioFlywheelTimeText(new Date(2026, 11, 3, 9, 5).getTime())).toBe('12-03 09:05')
  expect(studioFlywheelTimeText(null)).toBe('—')
})

test('a token count is written in thousands and millions with one decimal', () => {
  expect(studioFlywheelTokenText(999)).toBe('999')
  expect(studioFlywheelTokenText(28_000)).toBe('28.0k')
  expect(studioFlywheelTokenText(1_250_000)).toBe('1.3M')
  expect(studioFlywheelTokenText(undefined)).toBe('—')
})

test('a duration is written in seconds from one second up, and in milliseconds under it', () => {
  expect(studioFlywheelDurationText(1500)).toBe('1.5s')
  expect(studioFlywheelDurationText(999.6)).toBe('1000ms')
  expect(studioFlywheelDurationText(null)).toBe('—')
})
