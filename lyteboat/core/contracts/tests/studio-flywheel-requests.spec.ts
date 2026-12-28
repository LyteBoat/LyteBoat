import { expect, test } from 'vitest'
import { FLYWHEEL_REVIEW_MAX_TURNS } from '@lyteboat/contracts/flywheel'
import {
  studioFlywheelCaseWriteRequestSchema, studioFlywheelIssueConfirmRequestSchema, studioFlywheelIssueVerifyRequestSchema, studioFlywheelReviewCreateRequestSchema,
} from '@lyteboat/contracts/studio-flywheel'

const accepts = (schema: { safeParse(input: unknown): { success: boolean } }, input: unknown): boolean => schema.safeParse(input).success

test('a review is started from hand-picked turns or from a filter, never both and never neither', () => {
  const turns = [{ sessionId: 's1', turn: 2 }]
  const filter = { day: '2026-12-21', limit: 50, quality: 'low', contextLoss: true }

  expect(accepts(studioFlywheelReviewCreateRequestSchema, { agentId: 'helpdesk', turns })).toBe(true)
  expect(accepts(studioFlywheelReviewCreateRequestSchema, { agentId: 'helpdesk', filter, name: '低分复查', judgeModel: 'provider/model-name' })).toBe(true)
  expect(accepts(studioFlywheelReviewCreateRequestSchema, { agentId: 'helpdesk', turns, filter })).toBe(false)
  expect(accepts(studioFlywheelReviewCreateRequestSchema, { agentId: 'helpdesk' })).toBe(false)
})

test('a review request is refused when it asks for more turns than a review holds, an unknown condition, or a model without its provider', () => {
  const filter = { day: '2026-12-21', limit: FLYWHEEL_REVIEW_MAX_TURNS }

  expect(accepts(studioFlywheelReviewCreateRequestSchema, { agentId: 'helpdesk', filter })).toBe(true)
  expect(accepts(studioFlywheelReviewCreateRequestSchema, { agentId: 'helpdesk', filter: { ...filter, limit: FLYWHEEL_REVIEW_MAX_TURNS + 1 } })).toBe(false)
  expect(accepts(studioFlywheelReviewCreateRequestSchema, { agentId: 'helpdesk', filter: { ...filter, channel: 'app' } })).toBe(false)
  expect(accepts(studioFlywheelReviewCreateRequestSchema, { agentId: 'helpdesk', filter, judgeModel: 'model-name' })).toBe(false)
})

test('a confirmation may take a corrected category back with null, and names only a known category', () => {
  expect(accepts(studioFlywheelIssueConfirmRequestSchema, { agentId: 'helpdesk', state: 'confirmed', category: 'tool_misuse', rootCause: '查错了表' })).toBe(true)
  expect(accepts(studioFlywheelIssueConfirmRequestSchema, { agentId: 'helpdesk', state: 'pending', category: null })).toBe(true)
  expect(accepts(studioFlywheelIssueConfirmRequestSchema, { agentId: 'helpdesk', state: 'confirmed', category: 'memory_missing' })).toBe(false)
  expect(accepts(studioFlywheelIssueConfirmRequestSchema, { agentId: 'helpdesk', state: 'confirmed', rootCause: 'x'.repeat(4001) })).toBe(false)
})

test('a verification names at least one issue and one of the three actions', () => {
  expect(accepts(studioFlywheelIssueVerifyRequestSchema, { agentId: 'helpdesk', issueIds: ['i1'], action: 'recheck' })).toBe(true)
  expect(accepts(studioFlywheelIssueVerifyRequestSchema, { agentId: 'helpdesk', issueIds: [], action: 'verified' })).toBe(false)
  expect(accepts(studioFlywheelIssueVerifyRequestSchema, { agentId: 'helpdesk', issueIds: ['i1'], action: 'fixed' })).toBe(false)
})

test('a case to write has at least one question that is not blank, and only expectations an eval case file knows', () => {
  const written = { issueId: 'i1', context: { customer: 'test-customer-1' }, turns: [{ message: '上个月的记录在哪看' }], expect: { skill: 'record-lookup', tools: { called: ['search_records'] } } }

  expect(accepts(studioFlywheelCaseWriteRequestSchema, { agentId: 'helpdesk', cases: [written] })).toBe(true)
  expect(accepts(studioFlywheelCaseWriteRequestSchema, { agentId: 'helpdesk', cases: [{ ...written, turns: [] }] })).toBe(false)
  expect(accepts(studioFlywheelCaseWriteRequestSchema, { agentId: 'helpdesk', cases: [{ ...written, turns: [{ message: '  ' }] }] })).toBe(false)
  expect(accepts(studioFlywheelCaseWriteRequestSchema, { agentId: 'helpdesk', cases: [{ ...written, expect: { judge: '回答礼貌' } }] })).toBe(false)
})

test('a case may name the context places a person acknowledged, as a list of non-empty texts', () => {
  const written = { issueId: 'i1', context: { customer: 'returning-buyer' }, turns: [{ message: '上个月的记录在哪看' }], expect: { outcome: 'completed' } }

  expect(accepts(studioFlywheelCaseWriteRequestSchema, { agentId: 'helpdesk', cases: [{ ...written, acknowledgedContextPaths: ['context.customer'] }] })).toBe(true)
  expect(accepts(studioFlywheelCaseWriteRequestSchema, { agentId: 'helpdesk', cases: [{ ...written, acknowledgedContextPaths: [] }] })).toBe(true)
  expect(accepts(studioFlywheelCaseWriteRequestSchema, { agentId: 'helpdesk', cases: [{ ...written, acknowledgedContextPaths: [''] }] })).toBe(false)
  expect(accepts(studioFlywheelCaseWriteRequestSchema, { agentId: 'helpdesk', cases: [{ ...written, acknowledgedContextPaths: 'context.customer' }] })).toBe(false)
})
