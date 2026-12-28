import { expect, test } from 'vitest'
import { isStudioInsightScoringUnderWay, studioInsightStatusBadge, studioInsightTurnProgress } from '../src/client/studio-insight-status-badge.ts'
import { studioInsightStatusFixture } from './fixtures/studio-insight-answers.ts'

test('the badge says nothing until the scoring state is read', () => {
  expect(studioInsightStatusBadge(null)).toBeNull()
  expect(studioInsightTurnProgress(null)).toEqual({ done: 0, total: 0, active: 0 })
})

test('the badge warns that scoring is off before anything else', () => {
  const off = studioInsightStatusFixture({ evaluationEnabled: false, ready: false, notReadyReason: 'no model', turnDayCounts: { completed: 1, pending: 2, running: 0, failed: 0 } })

  expect(studioInsightStatusBadge(off)).toEqual({ text: '飞轮已关闭', tone: 'warn', dot: 'none' })
})

test('the badge says no scoring process runs, before the model\'s state and the day\'s queued jobs, when none serves the agent', () => {
  const stopped = studioInsightStatusFixture({ served: false, ready: false, notReadyReason: 'no model', turnDayCounts: { completed: 1, pending: 2, running: 0, failed: 0 } })

  expect(studioInsightStatusBadge(stopped)).toMatchObject({ text: '评分服务没有运行', tone: 'warn', dot: 'none' })
  expect(studioInsightStatusBadge(studioInsightStatusFixture({ served: false, evaluationEnabled: false }))?.text).toBe('飞轮已关闭')
})

test('the day\'s scoring is under way only while jobs are queued or running and a scoring process serves the agent', () => {
  const queued = { completed: 1, pending: 2, running: 0, failed: 0 }

  expect(isStudioInsightScoringUnderWay(studioInsightStatusFixture({ turnDayCounts: queued }))).toBe(true)
  expect(isStudioInsightScoringUnderWay(studioInsightStatusFixture({ turnDayCounts: queued, served: false }))).toBe(false)
  expect(isStudioInsightScoringUnderWay(studioInsightStatusFixture())).toBe(false)
  expect(isStudioInsightScoringUnderWay(null)).toBe(false)
})

test('the badge says the model is not ready, with the reason as its tooltip when there is one', () => {
  expect(studioInsightStatusBadge(studioInsightStatusFixture({ ready: false, notReadyReason: 'the agent declares no model' })))
    .toEqual({ text: '模型未就绪', tone: 'err', dot: 'none', title: 'the agent declares no model' })
  expect(studioInsightStatusBadge(studioInsightStatusFixture({ ready: false }))).toEqual({ text: '模型未就绪', tone: 'err', dot: 'none' })
})

test('the badge counts the day\'s jobs done over all of them while some are queued or running, even when scoring is held', () => {
  const underWay = studioInsightStatusFixture({ monitoringPaused: true, turnDayCounts: { completed: 12, pending: 5, running: 2, failed: 1 } })

  expect(studioInsightTurnProgress(underWay)).toEqual({ done: 12, total: 20, active: 7 })
  expect(studioInsightStatusBadge(underWay)).toEqual({ text: '分析中 12/20', tone: '', dot: 'accent' })
})

test('the badge says scoring is held, or watching, when no job of the day is queued or running', () => {
  expect(studioInsightStatusBadge(studioInsightStatusFixture({ monitoringPaused: true }))).toEqual({ text: '自动分析已暂停', tone: '', dot: 'idle' })
  expect(studioInsightStatusBadge(studioInsightStatusFixture({ turnDayCounts: { completed: 3, pending: 0, running: 0, failed: 4 } }))).toEqual({ text: '监控中', tone: '', dot: 'idle' })
})
