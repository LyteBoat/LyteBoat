import { expect, test } from 'vitest'
import { studioInsightStatusBadge, studioInsightTurnProgress } from '../src/client/studio-insight-status-badge.ts'
import { studioInsightStatusFixture } from './fixtures/studio-insight-answers.ts'

test('the badge says nothing until the scoring state is read', () => {
  expect(studioInsightStatusBadge(null)).toBeNull()
  expect(studioInsightTurnProgress(null)).toEqual({ done: 0, total: 0, active: 0 })
})

test('the badge warns that scoring is off before anything else', () => {
  const off = studioInsightStatusFixture({ evaluationEnabled: false, ready: false, notReadyReason: 'no model', turnDayCounts: { completed: 1, pending: 2, running: 0, failed: 0 } })

  expect(studioInsightStatusBadge(off)).toEqual({ text: '飞轮已关闭', tone: 'warn', dot: 'none' })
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
