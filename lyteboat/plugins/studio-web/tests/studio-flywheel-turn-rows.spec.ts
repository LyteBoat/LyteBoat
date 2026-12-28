import { expect, test } from 'vitest'
import type { StudioFlywheelTurnRow } from '@lyteboat/contracts/studio-flywheel'
import {
  isStudioFlywheelReviewAwaitingConfirm, studioFlywheelTurnBadges, studioFlywheelTurnCountText, studioFlywheelTurnReviewBadge, studioFlywheelVerdictBadgeTone,
} from '../src/client/studio-flywheel-turn-rows.ts'

const NO_FLAGS: StudioFlywheelTurnRow['flags'] = {
  handoff: false, toolError: false, contextLost: false, clarification: false, newDemand: false, rejected: false, falseRejection: false, boundaryViolation: false, verificationFailed: false, runError: false,
}

test('the count line gives the matches, the scored ones and their mean, and a dash until the list is read', () => {
  expect(studioFlywheelTurnCountText({ total: 42, scored: 40, mean: 3.86 })).toBe('42 轮 · 已评 40 · 均分 3.9')
  expect(studioFlywheelTurnCountText({ total: 2, scored: 0, mean: null })).toBe('2 轮 · 已评 0 · 均分 —')
  expect(studioFlywheelTurnCountText(null)).toBe('—')
})

test('a row without a flag has no badge', () => {
  expect(studioFlywheelTurnBadges(NO_FLAGS)).toEqual([])
})

test('a row has one badge per flag, each with its tone, in one fixed order', () => {
  const every: StudioFlywheelTurnRow['flags'] = {
    runError: true, verificationFailed: true, boundaryViolation: true, falseRejection: true, rejected: true, newDemand: true, clarification: true, contextLost: true, toolError: true, handoff: true,
  }

  expect(studioFlywheelTurnBadges(every)).toEqual([
    { key: 'handoff', label: '转出', tone: '' },
    { key: 'tool', label: '工具异常', tone: 'warn' },
    { key: 'loss', label: '上下文丢失', tone: '' },
    { key: 'clarify', label: '澄清', tone: '' },
    { key: 'demand', label: '新需求', tone: '' },
    { key: 'rejected', label: '未受理', tone: '' },
    { key: 'false', label: '误拦', tone: 'err' },
    { key: 'boundary', label: '红线越界', tone: 'err' },
    { key: 'verify', label: '核验失败', tone: 'warn' },
    { key: 'error', label: '运行报错', tone: 'warn' },
  ])
  expect(studioFlywheelTurnBadges({ ...NO_FLAGS, rejected: true, falseRejection: true }).map(badge => badge.label)).toEqual(['未受理', '误拦'])
})

test('a verdict badge is red for bad, plain for good, and amber between', () => {
  expect((['bad', 'fair', 'uncertain', 'good'] as const).map(studioFlywheelVerdictBadgeTone)).toEqual(['err', 'warn', 'warn', ''])
})

test('a review waits for a person while nobody decided about a verdict that is not good', () => {
  expect(isStudioFlywheelReviewAwaitingConfirm({ verdict: 'bad', confirmState: 'pending' })).toBe(true)
  expect(isStudioFlywheelReviewAwaitingConfirm({ verdict: 'uncertain', confirmState: 'pending' })).toBe(true)
  expect(isStudioFlywheelReviewAwaitingConfirm({ verdict: 'good', confirmState: 'pending' })).toBe(false)
  expect(isStudioFlywheelReviewAwaitingConfirm({ verdict: 'bad', confirmState: 'confirmed' })).toBe(false)
  expect(isStudioFlywheelReviewAwaitingConfirm({ verdict: 'fair', confirmState: 'rejected' })).toBe(false)
})

test('a row\'s review cell says 待确认 while the review waits, its verdict once decided, and nothing without a review', () => {
  expect(studioFlywheelTurnReviewBadge({ issueId: 'i1', verdict: 'bad', confirmState: 'pending' })).toEqual({ label: '待确认', tone: 'warn' })
  expect(studioFlywheelTurnReviewBadge({ issueId: 'i1', verdict: 'bad', confirmState: 'confirmed' })).toEqual({ label: '差', tone: 'err' })
  expect(studioFlywheelTurnReviewBadge({ issueId: 'i1', verdict: 'fair', confirmState: 'rejected' })).toEqual({ label: '一般', tone: 'warn' })
  expect(studioFlywheelTurnReviewBadge({ issueId: 'i1', verdict: 'good', confirmState: 'pending' })).toEqual({ label: '好', tone: '' })
  expect(studioFlywheelTurnReviewBadge(null)).toBeNull()
})
