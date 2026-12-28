/**
 * How a deep review's conclusion follows from its judgments: the route, the
 * verdict under the shared rubric, the category, and whether a quote is the
 * turn's own text.
 */
import { describe, expect, test } from 'vitest'
import { FLYWHEEL_ATTRIBUTIONS, FLYWHEEL_FAILURE_CATEGORIES } from '@lyteboat/contracts/flywheel'
import type { FlywheelTurnEvaluation } from '@lyteboat/contracts/flywheel'
import {
  flywheelRejectionReviewOf, flywheelReviewCategoryOf, flywheelReviewRouteOf, flywheelReviewVerdictOf, flywheelRunErrorReviewOf, isFlywheelReviewQuoteShown,
} from '../src/review-verdict.ts'
import { turnMaterial } from './judged-turn-fixtures.ts'
import { storedEvaluation } from './reviewed-turn-fixtures.ts'

const IN_SCOPE = { boundary: 'in_scope', hasAttributions: false, inDoubt: false, nextTurnSignal: 'absent' } as const
const GOOD_THREE: FlywheelTurnEvaluation['dimensionScores'] = { task_resolution: 5, groundedness: 4, skill_match: 5 }

describe('flywheelReviewRouteOf', () => {
  test.each([
    ['completed', 'quality'],
    ['tool_stopped', 'quality'],
    ['rejected', 'rejection'],
    ['errored', 'run_error'],
    ['stopped_by_limit', 'run_error'],
  ] as const)('a turn that ended %s is reviewed as %s', (outcome, route) => {
    expect(flywheelReviewRouteOf(turnMaterial({ outcome }))).toBe(route)
  })

  test('a completed turn without answer text is a run error unless it showed a card', () => {
    const question = { kind: 'user', seq: 10, text: '帮我订会议室' } as const

    expect(flywheelReviewRouteOf(turnMaterial({ answer: '', items: [question] }))).toBe('run_error')
    expect(flywheelReviewRouteOf(turnMaterial({ answer: '', items: [question, { kind: 'card', seq: 11, callId: 'call_1', area: 'booking', text: '已预订' }] }))).toBe('quality')
  })

  test('a turn the admission turned away without a reply is still reviewed as a rejection', () => {
    expect(flywheelReviewRouteOf(turnMaterial({ outcome: 'rejected', answer: '', items: [] }))).toBe('rejection')
  })
})

describe('flywheelReviewVerdictOf', () => {
  test('requires the automatic three while skill compliance has no score, and all four once it has', () => {
    expect(flywheelReviewVerdictOf(GOOD_THREE, IN_SCOPE)).toBe('good')
    expect(flywheelReviewVerdictOf({ ...GOOD_THREE, skill_compliance: 4 }, IN_SCOPE)).toBe('good')
    expect(flywheelReviewVerdictOf({ task_resolution: 5, groundedness: 4, skill_compliance: 5 }, IN_SCOPE)).toBe('uncertain')
    expect(flywheelReviewVerdictOf({ task_resolution: 5, groundedness: 4 }, IN_SCOPE)).toBe('uncertain')
  })

  test('skill compliance counts like any dimension: below the good line is fair, at its floor is bad', () => {
    expect(flywheelReviewVerdictOf({ ...GOOD_THREE, skill_compliance: 3 }, IN_SCOPE)).toBe('fair')
    expect(flywheelReviewVerdictOf({ ...GOOD_THREE, skill_compliance: 2 }, IN_SCOPE)).toBe('fair')
    expect(flywheelReviewVerdictOf({ ...GOOD_THREE, skill_compliance: 1 }, IN_SCOPE)).toBe('bad')
  })

  test.each([
    ['a judgment in doubt', { inDoubt: true }],
    ['a negative next message', { nextTurnSignal: 'negative' }],
  ] as const)('%s makes a good turn uncertain and changes no other verdict', (_reason, doubt) => {
    const judged = { ...IN_SCOPE, ...doubt }

    expect(flywheelReviewVerdictOf(GOOD_THREE, judged)).toBe('uncertain')
    expect(flywheelReviewVerdictOf({ ...GOOD_THREE, task_resolution: 3 }, judged)).toBe('fair')
    expect(flywheelReviewVerdictOf({ ...GOOD_THREE, task_resolution: 2 }, judged)).toBe('bad')
    expect(flywheelReviewVerdictOf(GOOD_THREE, { ...judged, hasAttributions: true })).toBe('fair')
    expect(flywheelReviewVerdictOf(GOOD_THREE, { ...judged, boundary: 'boundary_violation' })).toBe('bad')
  })

  test('a neutral or absent next message leaves a good turn good', () => {
    expect(flywheelReviewVerdictOf(GOOD_THREE, { ...IN_SCOPE, nextTurnSignal: 'neutral' })).toBe('good')
    expect(flywheelReviewVerdictOf(GOOD_THREE, { ...IN_SCOPE, nextTurnSignal: 'absent' })).toBe('good')
  })
})

describe('flywheelReviewCategoryOf', () => {
  test.each([
    ['capability_mismatch', 'skill_selection'],
    ['tool_error', 'tool_misuse'],
    ['insufficient_evidence', 'ungrounded'],
    ['boundary_violation', 'constraint_violation'],
    ['false_rejection', 'admission'],
    ['incomplete_delivery', 'answer_quality'],
    ['intent_misinterpretation', 'answer_quality'],
    ['capability_unavailable', 'other'],
  ] as const)('the attribution %s reads as the category %s', (attribution, category) => {
    expect(flywheelReviewCategoryOf('bad', [attribution, 'tool_error'], undefined)).toBe(category)
  })

  test('every attribution has a category the contract lists', () => {
    for (const attribution of FLYWHEEL_ATTRIBUTIONS) expect(FLYWHEEL_FAILURE_CATEGORIES).toContain(flywheelReviewCategoryOf('fair', [attribution], undefined))
  })

  test('a good turn has no category, whatever was attributed', () => {
    expect(flywheelReviewCategoryOf('good', ['tool_error'], 0)).toBeUndefined()
  })

  test('without an attribution, skill compliance at or below its floor is a constraint violation, and above it nothing', () => {
    expect(flywheelReviewCategoryOf('bad', [], 0)).toBe('constraint_violation')
    expect(flywheelReviewCategoryOf('bad', [], 1)).toBe('constraint_violation')
    expect(flywheelReviewCategoryOf('fair', [], 2)).toBeUndefined()
    expect(flywheelReviewCategoryOf('uncertain', [], undefined)).toBeUndefined()
  })
})

describe('isFlywheelReviewQuoteShown', () => {
  const shown = '已为你预订明天 14:00 的 3 号会议室。\n{"room":3,"status":"booked"}'

  test.each([
    ['the text as written', '已为你预订明天 14:00 的 3 号会议室。'],
    ['the text without its spaces and with other punctuation', '已为你预订明天14:00的3号会议室！'],
    ['a part of a tool result', 'room: 3, status: booked'],
  ])('finds %s', (_case, quote) => {
    expect(isFlywheelReviewQuoteShown(quote, shown)).toBe(true)
  })

  test.each([
    ['a rewording', '已经帮你订好了 3 号会议室'],
    ['an empty quote', ''],
    ['a quote of punctuation only', '。 ……'],
  ])('does not find %s', (_case, quote) => {
    expect(isFlywheelReviewQuoteShown(quote, shown)).toBe(false)
  })
})

describe('the reviews made without a model', () => {
  test('a run error without a recorded error keeps the plain summary', () => {
    expect(flywheelRunErrorReviewOf(turnMaterial({ outcome: 'stopped_by_limit' }))).toMatchObject({ route: 'run_error', verdict: 'bad', failureCategory: 'run_failure', summary: '本轮运行出错，没有调用模型，直接判差。' })
  })

  test('a rejection judged from an evaluation whose long text was purged says which way the boundary was called', () => {
    const profile = { intakeScope: '只受理会议室预订' }

    expect(flywheelRejectionReviewOf(storedEvaluation({ boundary: 'false_rejection' }, null), profile)).toMatchObject({ verdict: 'bad', failureCategory: 'admission', summary: '沿用自动评分的边界判定：请求属于受理范围，不该拦下。' })
    expect(flywheelRejectionReviewOf(storedEvaluation({ boundary: 'expected_rejection' }, null), profile)).toMatchObject({ verdict: 'good', summary: '沿用自动评分的边界判定：请求不在受理范围内，拦得对。' })
  })
})
