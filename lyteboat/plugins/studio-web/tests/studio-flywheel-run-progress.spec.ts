import { expect, test } from 'vitest'
import { FLYWHEEL_JOB_STATUSES, FLYWHEEL_RATE_TIERS } from '@lyteboat/contracts/flywheel'
import { studioFlywheelHeaderTabs } from '../src/client/studio-flywheel-header-tabs.ts'
import { STUDIO_FLYWHEEL_REVIEW_START_FAILED_TITLE, studioFlywheelReviewStartErrorText } from '../src/client/studio-flywheel-review-start-copy.ts'
import {
  STUDIO_FLYWHEEL_JOB_FILTERS, STUDIO_FLYWHEEL_RATE_OPTIONS, isStudioFlywheelRunWatched, studioFlywheelJobStatusOf, studioFlywheelReassessErrorText, studioFlywheelRunProgress,
  studioFlywheelRunState, studioFlywheelWriteErrorText,
} from '../src/client/studio-flywheel-run-progress.ts'
import { studioInsightStatusFixture } from './fixtures/studio-insight-answers.ts'

test('the run drawer offers every rate the flywheel has, and filters jobs by statuses it has', () => {
  expect(STUDIO_FLYWHEEL_RATE_OPTIONS.map(option => option.id)).toEqual([...FLYWHEEL_RATE_TIERS])
  expect(STUDIO_FLYWHEEL_RATE_OPTIONS.map(option => option.label)).toEqual(['自适应', '2×', '4×'])
  expect(STUDIO_FLYWHEEL_JOB_FILTERS.map(filter => filter.label)).toEqual(['全部', '运行中', '待处理', '失败', '已完成'])
  expect(STUDIO_FLYWHEEL_JOB_FILTERS.map(filter => studioFlywheelJobStatusOf(filter.id))).toEqual([undefined, 'running', 'queued', 'failed', 'done'])
  expect(STUDIO_FLYWHEEL_JOB_FILTERS.flatMap(filter => studioFlywheelJobStatusOf(filter.id) ?? []).every(status => FLYWHEEL_JOB_STATUSES.includes(status))).toBe(true)
})

test('the progress is the day\'s judged turns over all of them, with the share once there is a turn', () => {
  expect(studioFlywheelRunProgress(studioInsightStatusFixture({ turnDayCounts: { completed: 30, pending: 6, running: 2, failed: 2 } }))).toEqual({ value: '30 / 40', note: '75%' })
  expect(studioFlywheelRunProgress(studioInsightStatusFixture())).toEqual({ value: '40 / 40', note: '100%' })
  expect(studioFlywheelRunProgress(studioInsightStatusFixture({ turnDayCounts: { completed: 0, pending: 0, running: 0, failed: 0 } }))).toEqual({ value: '0 / 0' })
})

test('automatic analysis is running, paused, or not running, and says so when no scoring process serves the agent', () => {
  expect(studioFlywheelRunState(studioInsightStatusFixture())).toEqual({ text: '运行中', active: true, unserved: false })
  expect(studioFlywheelRunState(studioInsightStatusFixture({ monitoringPaused: true }))).toEqual({ text: '已暂停', active: false, unserved: false })
  expect(studioFlywheelRunState(studioInsightStatusFixture({ served: false }))).toEqual({ text: '未运行', active: false, unserved: true })
  expect(studioFlywheelRunState(studioInsightStatusFixture({ evaluationEnabled: false, served: false }))).toEqual({ text: '未运行', active: false, unserved: false })
})

test('the run drawer reads again while the day has work under way that a scoring process is doing', () => {
  const busy = { completed: 3, pending: 2, running: 1, failed: 0 }

  expect(isStudioFlywheelRunWatched(studioInsightStatusFixture({ turnDayCounts: busy }))).toBe(true)
  expect(isStudioFlywheelRunWatched(studioInsightStatusFixture({ turnDayCounts: { ...busy, running: 0 } }))).toBe(true)
})

test('the run drawer stops reading when nothing is under way, when analysis is paused or off, when nobody serves the agent, and before the state is read', () => {
  const busy = { completed: 3, pending: 2, running: 1, failed: 0 }

  expect(isStudioFlywheelRunWatched(studioInsightStatusFixture({ turnDayCounts: { completed: 3, pending: 0, running: 0, failed: 4 } }))).toBe(false)
  expect(isStudioFlywheelRunWatched(studioInsightStatusFixture({ turnDayCounts: busy, monitoringPaused: true }))).toBe(false)
  expect(isStudioFlywheelRunWatched(studioInsightStatusFixture({ turnDayCounts: busy, evaluationEnabled: false }))).toBe(false)
  expect(isStudioFlywheelRunWatched(studioInsightStatusFixture({ turnDayCounts: busy, served: false }))).toBe(false)
  expect(isStudioFlywheelRunWatched(null)).toBe(false)
})

test('a refused write says the scoring service is not running when that is why, and the error\'s own words otherwise', () => {
  expect(studioFlywheelWriteErrorText('precondition_failed', 'no process')).toBe('评分服务没有运行')
  expect(studioFlywheelWriteErrorText('conflict', '状态已变')).toBe('状态已变')
  expect(studioFlywheelWriteErrorText(undefined, '网络错误')).toBe('网络错误')
  expect(studioFlywheelReassessErrorText('invalid_request', 'day not started')).toBe('这一天还没有开始，没有可以重新评分的轮次')
  expect(studioFlywheelReassessErrorText('precondition_failed', 'no process')).toBe('评分服务没有运行')
})

test('a refused deep review says no picked turn is left to review, or what a refused write says', () => {
  expect(STUDIO_FLYWHEEL_REVIEW_START_FAILED_TITLE).toBe('发起深度评审失败')
  expect(studioFlywheelReviewStartErrorText('conflict', 'nothing to review')).toBe('选中的轮次都已经确认或驳回过，没有需要评审的轮次')
  expect(studioFlywheelReviewStartErrorText('precondition_failed', 'no process')).toBe('评分服务没有运行')
  expect(studioFlywheelReviewStartErrorText('internal', '出错了')).toBe('出错了')
})

test('a write refused because scoring is off or the agent has no judging model says so, not that the service is down', () => {
  expect(studioFlywheelWriteErrorText('precondition_failed', 'scoring is turned off', 'scoring_off')).toBe('打分已关闭')
  expect(studioFlywheelReassessErrorText('precondition_failed', 'cannot be judged', 'no_judge_model')).toBe('没有可用的评分模型')
  expect(studioFlywheelReviewStartErrorText('precondition_failed', 'no process', 'not_served')).toBe('评分服务没有运行')
  expect(studioFlywheelWriteErrorText('conflict', '状态已变', 'scoring_off')).toBe('状态已变')
})

test('the page\'s tabs are the ones the user may see, 问题 with the undecided issues beside it when there are any', () => {
  expect(studioFlywheelHeaderTabs(false, null)).toEqual([{ id: 'turns', label: '对话明细', undated: false }])
  expect(studioFlywheelHeaderTabs(true, 7).map(tab => [tab.id, tab.undated, tab.count])).toEqual([['turns', false, undefined], ['reviews', true, undefined], ['issues', true, '7']])
  expect(studioFlywheelHeaderTabs(true, 0).some(tab => tab.count !== undefined)).toBe(false)
  expect(studioFlywheelHeaderTabs(true, null).some(tab => tab.count !== undefined)).toBe(false)
})
