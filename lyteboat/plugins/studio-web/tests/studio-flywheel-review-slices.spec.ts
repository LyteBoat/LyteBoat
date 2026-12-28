import { describe, expect, test } from 'vitest'
import type { FlywheelTurnFilter } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelAlignment } from '@lyteboat/contracts/studio-flywheel'
import {
  STUDIO_FLYWHEEL_REVIEW_DEFAULT_TURNS,
  STUDIO_FLYWHEEL_REVIEW_MAX_TURNS,
  STUDIO_FLYWHEEL_REVIEW_SLICES,
  isStudioFlywheelReviewDay,
  isStudioFlywheelReviewModel,
  studioFlywheelReviewDefaultName,
  studioFlywheelReviewRequestOf,
  studioFlywheelReviewSliceOf,
  studioFlywheelReviewTurnLimit,
} from '../src/client/studio-flywheel-review-slices.ts'

/** The part of a day's statistics the conditions count from. */
const ALIGNMENT = {
  totals: { evaluatedTurns: 90, scoredTurns: 80, mean: 3.9, lowScoreTurns: 11, clarificationTurns: 7, newDemandTurns: 5, contextLossTurns: 3, verificationFailedTurns: 2 },
  anomalies: [{ key: 'tool_error', count: 4 }, { key: 'boundary_violation', count: 1 }],
} as StudioFlywheelAlignment

describe('the conditions of a new review', () => {
  const filters: [string, FlywheelTurnFilter, number][] = [
    ['low', { quality: 'low' }, 11],
    ['context_loss', { contextLoss: true }, 3],
    ['boundary_violation', { anomaly: 'boundary_violation' }, 1],
    ['false_rejection', { anomaly: 'false_rejection' }, 0],
    ['tool_error', { anomaly: 'tool_error' }, 4],
    ['verification_failed', { verification: 'verification_failed' }, 2],
    ['clarification', { clarification: true }, 7],
    ['new_demand', { newDemand: true }, 5],
  ]

  test('are listed in one fixed order, each with a label', () => {
    expect(STUDIO_FLYWHEEL_REVIEW_SLICES.map(slice => slice.key)).toEqual(filters.map(([key]) => key))
    expect(STUDIO_FLYWHEEL_REVIEW_SLICES.map(slice => slice.label)).toEqual(['低分（< 3 分）', '上下文丢失', 'P0 红线越界', 'P1 误拦', 'P1 工具异常', 'P2 数值核验失败', '澄清', '新需求'])
  })

  test.each(filters)('the %s condition filters the turns one way and counts them in the day\'s statistics', (key, filter, count) => {
    const slice = studioFlywheelReviewSliceOf(key)

    expect(slice.key).toBe(key)
    expect(slice.filter).toEqual(filter)
    expect(slice.count(ALIGNMENT)).toBe(count)
  })

  test('fall back to the low-score condition when a key names none', () => {
    expect(studioFlywheelReviewSliceOf('nope').key).toBe('low')
  })
})

describe('what a person types into a new review', () => {
  test('is a day when written as year-month-day and on the calendar', () => {
    expect(isStudioFlywheelReviewDay('2026-12-21')).toBe(true)
    expect(isStudioFlywheelReviewDay('2026-02-30')).toBe(false)
    expect(isStudioFlywheelReviewDay('2026-1-5')).toBe(false)
    expect(isStudioFlywheelReviewDay('')).toBe(false)
  })

  test('is a model when left blank or written as provider and model', () => {
    expect(isStudioFlywheelReviewModel('')).toBe(true)
    expect(isStudioFlywheelReviewModel('  ')).toBe(true)
    expect(isStudioFlywheelReviewModel('provider/judge-large')).toBe(true)
    expect(isStudioFlywheelReviewModel('judge-large')).toBe(false)
    expect(isStudioFlywheelReviewModel('provider/')).toBe(false)
    expect(isStudioFlywheelReviewModel('pro vider/judge')).toBe(false)
  })

  test('is a turn limit between one and the most a review takes', () => {
    expect(studioFlywheelReviewTurnLimit(String(STUDIO_FLYWHEEL_REVIEW_DEFAULT_TURNS), STUDIO_FLYWHEEL_REVIEW_MAX_TURNS)).toBe(50)
    expect(studioFlywheelReviewTurnLimit('12.7', STUDIO_FLYWHEEL_REVIEW_MAX_TURNS)).toBe(12)
    expect(studioFlywheelReviewTurnLimit('0', STUDIO_FLYWHEEL_REVIEW_MAX_TURNS)).toBe(1)
    expect(studioFlywheelReviewTurnLimit('-4', STUDIO_FLYWHEEL_REVIEW_MAX_TURNS)).toBe(1)
    expect(studioFlywheelReviewTurnLimit('abc', STUDIO_FLYWHEEL_REVIEW_MAX_TURNS)).toBe(1)
    expect(studioFlywheelReviewTurnLimit('5000', STUDIO_FLYWHEEL_REVIEW_MAX_TURNS)).toBe(STUDIO_FLYWHEEL_REVIEW_MAX_TURNS)
  })

  test('is a turn limit no larger than the deployment allows when that is fewer than any deployment may', () => {
    expect(studioFlywheelReviewTurnLimit('50', 20)).toBe(20)
    expect(studioFlywheelReviewTurnLimit('20', 20)).toBe(20)
    expect(studioFlywheelReviewTurnLimit('7', 20)).toBe(7)
  })
})

describe('the request a new review makes', () => {
  const choice = { agentId: 'desk', day: '2026-12-21', slice: studioFlywheelReviewSliceOf('tool_error'), limit: 30, name: '', judgeModel: '' }

  test('names the review after the day and the condition and leaves the model out when both are blank', () => {
    expect(studioFlywheelReviewDefaultName('2026-12-21', studioFlywheelReviewSliceOf('low'))).toBe('深度评审 · 2026-12-21 · 低分')
    expect(studioFlywheelReviewRequestOf(choice)).toEqual({
      agentId: 'desk', name: '深度评审 · 2026-12-21 · P1 工具异常', filter: { anomaly: 'tool_error', day: '2026-12-21', limit: 30 },
    })
  })

  test('carries the name and the model as typed, trimmed', () => {
    expect(studioFlywheelReviewRequestOf({ ...choice, name: ' 周一退款 ', judgeModel: ' provider/judge-large ' })).toEqual({
      agentId: 'desk', name: '周一退款', judgeModel: 'provider/judge-large', filter: { anomaly: 'tool_error', day: '2026-12-21', limit: 30 },
    })
  })
})
