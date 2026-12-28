import { expect, test } from 'vitest'
import { FLYWHEEL_DIMENSIONS, FLYWHEEL_DIMENSION_FLOORS, type FlywheelTurnEvaluation, type FlywheelTurnReview } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelIssue, StudioFlywheelTurnDetail } from '@lyteboat/contracts/studio-flywheel'
import {
  STUDIO_FLYWHEEL_DIMENSIONS, isStudioFlywheelTurnAnIssue, studioFlywheelAutoScoreRows, studioFlywheelIssueCategory, studioFlywheelIssueDecisionText, studioFlywheelReviewRows,
  studioFlywheelTranscriptQuotes, studioFlywheelTurnActions, studioFlywheelTurnSubtitle,
} from '../src/client/studio-flywheel-turn-detail.ts'

type TurnEvaluation = NonNullable<StudioFlywheelTurnDetail['evaluation']>

function evaluationLongText(overrides: Partial<FlywheelTurnEvaluation> = {}): FlywheelTurnEvaluation {
  return {
    boundary: 'in_scope',
    summary: '查到了记录，但金额与工具结果不符',
    capabilities: [
      { capability: '查询', dimensions: { task_resolution: { score: 4, reason: '给出了记录', evidence: [3] }, groundedness: { score: 2, reason: '金额与工具结果不符', evidence: [4] }, skill_match: { score: 5, reason: '', evidence: [] } } },
      { capability: '预约', dimensions: { task_resolution: { score: 4, reason: '给出了记录', evidence: [3] }, groundedness: { score: 3, reason: '时间没有依据', evidence: [5] } } },
    ],
    dimensionScores: { task_resolution: 4, groundedness: 2, skill_match: 5 },
    score: 3.4,
    verdict: 'bad',
    verification: 'verified',
    attributions: [],
    evidence: [{ seq: 3, role: 'user', excerpt: '查一下昨天的记录' }, { seq: 4, role: 'tool', excerpt: '{"amount": 120}' }, { seq: 4, role: 'assistant', excerpt: '昨天的金额是 210' }],
    ...overrides,
  }
}

function turnEvaluation(detail: FlywheelTurnEvaluation | null = evaluationLongText()): TurnEvaluation {
  return {
    agentId: 'helpdesk', sessionId: 's1', turn: 2, evaluationId: 'e1', day: '2026-12-14', askedAt: 1, outcome: 'completed', firstTurn: false, capabilityId: 'lookup',
    dimensionScores: { task_resolution: 4, groundedness: 2, skill_match: 5 }, score: 3.4, verdict: 'bad', boundary: 'in_scope', verification: 'verified', attributions: [], contextLost: false,
    stamp: { model: 'judge', rubricVersion: '1', promptVersion: '1' }, revision: 1, evaluatedAt: 2, capabilityName: '查询', detail,
  }
}

/** A review turn without a judgment: still judging, or failed to judge. */
function unjudgedIssue(judgeStatus: 'pending' | 'error'): StudioFlywheelIssue {
  return { agentId: 'helpdesk', sessionId: 's1', turn: 2, id: 'i1', reviewId: 'r1', askedAt: 1, judgeStatus, confirmState: 'pending', status: 'open', reviewName: '周检', caseFile: null }
}

/** A review turn judged bad that nobody has decided about. */
function issue(overrides: Partial<StudioFlywheelIssue> = {}): StudioFlywheelIssue {
  return { ...unjudgedIssue('pending'), judgeStatus: 'done', verdict: 'bad', ...overrides }
}

function review(overrides: Partial<FlywheelTurnReview> = {}): FlywheelTurnReview {
  return {
    route: 'quality', verdict: 'bad', score: 2.8, summary: '答非所问', nextTurnSignal: 'negative', reusedEvaluation: true,
    dimensions: [
      { dimension: 'skill_compliance', score: 1, rationale: '跳过了核对步骤', evidence: [] },
      { dimension: 'task_resolution', score: 3.6, rationale: '', evidence: [] },
      { dimension: 'groundedness', score: null, rationale: '没有工具结果可比', evidence: [] },
    ],
    ...overrides,
  }
}

test('the drawer\'s dimensions are the flywheel\'s, each with the floor the flywheel holds it to', () => {
  expect(STUDIO_FLYWHEEL_DIMENSIONS.map(dimension => dimension.key).toSorted()).toEqual([...FLYWHEEL_DIMENSIONS].toSorted())
  expect(Object.fromEntries(STUDIO_FLYWHEEL_DIMENSIONS.map(dimension => [dimension.key, dimension.floor]))).toEqual(FLYWHEEL_DIMENSION_FLOORS)
  expect(STUDIO_FLYWHEEL_DIMENSIONS.map(dimension => `${dimension.box}·${dimension.label}`)).toEqual(['结果·任务解决', '结果·结果忠实', '过程·技能匹配', '过程·技能遵循'])
})

test('the automatic score lists each judged dimension with its score, whether it is at its floor, and the capabilities\' reasons said once', () => {
  expect(studioFlywheelAutoScoreRows(turnEvaluation())).toEqual([
    { key: 'task_resolution', label: '任务解决', scoreText: '4/5', ratio: 0.8, low: false, reason: '给出了记录' },
    { key: 'groundedness', label: '结果忠实', scoreText: '2/5', ratio: 0.4, low: true, reason: '金额与工具结果不符；时间没有依据' },
    { key: 'skill_match', label: '技能匹配', scoreText: '5/5', ratio: 1, low: false, reason: '' },
  ])
})

test('the automatic score keeps its numbers and loses its reasons once the long text is gone', () => {
  expect(studioFlywheelAutoScoreRows(turnEvaluation(null)).map(row => [row.label, row.scoreText, row.reason])).toEqual([['任务解决', '4/5', ''], ['结果忠实', '2/5', ''], ['技能匹配', '5/5', '']])
})

test('a deep review lists its dimensions in the drawer\'s order, each under its box, a reused one without words saying so', () => {
  expect(studioFlywheelReviewRows(review())).toEqual([
    { key: 'task_resolution', label: '任务解决', note: '结果', scoreText: '4/5', ratio: 0.72, low: false, reason: '沿用自动评分结论' },
    { key: 'groundedness', label: '结果忠实', note: '结果', scoreText: '—', ratio: 0, low: false, reason: '没有工具结果可比' },
    { key: 'skill_compliance', label: '技能遵循', note: '过程', scoreText: '1/5', ratio: 0.2, low: true, reason: '跳过了核对步骤' },
  ])
  expect(studioFlywheelReviewRows(review({ reusedEvaluation: false })).map(row => row.reason)).toEqual(['', '没有工具结果可比', '跳过了核对步骤'])
})

test('the transcript quotes the items the scores cite, and the question and reply when the long text is gone', () => {
  const detail: StudioFlywheelTurnDetail = { evaluation: turnEvaluation(), question: '查一下昨天的记录', reply: '昨天的金额是 210', sessionMissing: false, issue: null }

  expect(studioFlywheelTranscriptQuotes(detail)).toEqual([
    { key: '3-0', who: '#3 用户', text: '查一下昨天的记录' },
    { key: '4-1', who: '#4 工具', text: '{"amount": 120}' },
    { key: '4-2', who: '#4 助手', text: '昨天的金额是 210' },
  ])
  expect(studioFlywheelTranscriptQuotes({ ...detail, evaluation: turnEvaluation(null) })).toEqual([{ key: 'question', who: '用户', text: '查一下昨天的记录' }, { key: 'reply', who: '助手', text: '昨天的金额是 210' }])
  expect(studioFlywheelTranscriptQuotes({ ...detail, evaluation: null, question: null, reply: null })).toEqual([])
})

test('an issue\'s category is the one a person set, then the review\'s, then the one that outlived the review\'s text', () => {
  expect(studioFlywheelIssueCategory(issue({ categoryOverride: 'tool_misuse', review: review({ failureCategory: 'answer_quality' }), failureCategory: 'other' }))).toBe('tool_misuse')
  expect(studioFlywheelIssueCategory(issue({ review: review({ failureCategory: 'answer_quality' }), failureCategory: 'other' }))).toBe('answer_quality')
  expect(studioFlywheelIssueCategory(issue({ failureCategory: 'other' }))).toBe('other')
  expect(studioFlywheelIssueCategory(issue())).toBeUndefined()
})

test('a review turn is an issue once its verdict is not good or a person moved it on', () => {
  expect(isStudioFlywheelTurnAnIssue(issue())).toBe(true)
  expect(isStudioFlywheelTurnAnIssue(issue({ verdict: 'good' }))).toBe(false)
  expect(isStudioFlywheelTurnAnIssue(unjudgedIssue('pending'))).toBe(false)
  expect(isStudioFlywheelTurnAnIssue(issue({ verdict: 'good', confirmState: 'confirmed', status: 'confirmed' }))).toBe(true)
})

test('an issue says who decided about it and when, and nothing while nobody has', () => {
  const at = new Date(2026, 11, 14, 9, 5).getTime()

  expect(studioFlywheelIssueDecisionText(issue())).toBe('')
  expect(studioFlywheelIssueDecisionText(issue({ confirmState: 'confirmed', confirmedBy: 'ops', confirmedAt: at }))).toBe('已确认 · ops · 12-14 09:05')
  expect(studioFlywheelIssueDecisionText(issue({ confirmState: 'rejected' }))).toBe('已驳回')
})

test('the drawer names a turn by its session and number, and a review\'s turn by when it was asked and its skill', () => {
  const at = new Date(2026, 11, 14, 9, 5).getTime()
  const target = { sessionId: '7f3a91c2-5b0e-4d6a-9c1f-2e8d40b7a615', turn: 2 }

  expect(studioFlywheelTurnSubtitle(target, true, null)).toBe('#7f3a91c2 · 第 2 轮')
  expect(studioFlywheelTurnSubtitle({ ...target, issueId: 'i1' }, true, issue({ askedAt: at, skill: 'refund' }))).toBe('#7f3a91c2 · 第 2 轮')
  expect(studioFlywheelTurnSubtitle({ ...target, issueId: 'i1', reviewTurn: true }, true, issue({ askedAt: at, skill: 'refund' }))).toBe('12-14 09:05 · refund')
  expect(studioFlywheelTurnSubtitle({ ...target, issueId: 'i1' }, false, issue({ askedAt: at }))).toBe('12-14 09:05')
  expect(studioFlywheelTurnSubtitle(target, false, null)).toBeNull()
})

test('the drawer offers an editor what the turn\'s review allows: a review, a decision, undoing it, an eval case', () => {
  const evaluation = turnEvaluation()

  expect(studioFlywheelTurnActions({ evaluation, issue: null }, true)).toEqual(['review'])
  expect(studioFlywheelTurnActions({ evaluation, issue: unjudgedIssue('error') }, true)).toEqual(['review'])
  expect(studioFlywheelTurnActions({ evaluation, issue: issue() }, true)).toEqual(['reject', 'confirm'])
  expect(studioFlywheelTurnActions({ evaluation, issue: issue({ confirmState: 'rejected', status: 'dismissed' }) }, true)).toEqual(['unreject'])
  expect(studioFlywheelTurnActions({ evaluation, issue: issue({ confirmState: 'confirmed', status: 'confirmed' }) }, true)).toEqual(['unconfirm', 'case'])
  expect(studioFlywheelTurnActions({ evaluation, issue: issue({ confirmState: 'confirmed', status: 'reopened' }) }, true)).toEqual(['case'])
})

test('the drawer offers nothing to a viewer, for a turn never scored, while a review is judging, or once the issue has its case', () => {
  const evaluation = turnEvaluation()

  expect(studioFlywheelTurnActions({ evaluation, issue: issue() }, false)).toEqual([])
  expect(studioFlywheelTurnActions({ evaluation: null, issue: null }, true)).toEqual([])
  expect(studioFlywheelTurnActions({ evaluation, issue: unjudgedIssue('pending') }, true)).toEqual([])
  expect(studioFlywheelTurnActions({ evaluation, issue: issue({ confirmState: 'confirmed', status: 'converted' }) }, true)).toEqual([])
  expect(studioFlywheelTurnActions({ evaluation, issue: issue({ verdict: 'good' }) }, true)).toEqual([])
})

test('the drawer offers no second eval case for a recurred issue that already has one', () => {
  const recurredWithCase = issue({ confirmState: 'confirmed', status: 'reopened', caseId: 'flywheel-aaedb8de82b8' })

  expect(studioFlywheelTurnActions({ evaluation: turnEvaluation(), issue: recurredWithCase }, true)).toEqual([])
})
