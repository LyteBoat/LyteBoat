import { expect, test } from 'vitest'
import { ONTOLOGY_EXECUTION_STATUSES } from '@lyteboat/contracts/ontology'
import { accept, reject, unknown } from '@lyteboat/ontology'
import { ONTOLOGY_NEXT_STEP_FIX_PARAMS, ontologyExecutionNextStep, ontologyExecutionOutcome, ontologyExecutionResultOf } from '../src/ontology-execution-results.ts'
import { OntologyFactEvidence, OntologyRuleEvaluation } from '../src/ontology-query-results.ts'

const RESULT_KEYS = ['action', 'subject_id', 'params', 'mode', 'status', 'reason', 'next', 'notices', 'param_errors', 'rules', 'missing', 'evidence', 'needs_confirmation', 'execution_id', 'receipt']
const observedAt = new Date('2026-01-31T08:00:00Z')

function evidenceOf(fact: string, source: string, valueDigest = 'd1'): OntologyFactEvidence {
  return new OntologyFactEvidence({ fact, source, observedAt, found: true, valueDigest })
}

test('the next step says something for every status', () => {
  for (const status of ONTOLOGY_EXECUTION_STATUSES) expect(ontologyExecutionNextStep(status)).not.toBe('')
})

test('the next step of valid adds the page confirmation only for an action that needs it', () => {
  expect(ontologyExecutionNextStep('valid')).toBe('可以办。用 submit 提交，参数不变。')
  expect(ontologyExecutionNextStep('valid', { needsConfirmation: true })).toBe('可以办。用 submit 提交，参数不变。提交后要用户在页面上确认。')
  expect(ontologyExecutionNextStep('pending_confirmation', { needsConfirmation: true })).not.toContain('提交后要用户在页面上确认')
})

test('the next step of invalid tells the model to correct illegal params itself', () => {
  expect(ontologyExecutionNextStep('invalid', { paramsIllegal: true })).toBe(ONTOLOGY_NEXT_STEP_FIX_PARAMS)
  expect(ontologyExecutionNextStep('missing_input', { paramsIllegal: true })).toBe('向用户要 reason 里缺的参数，不替用户填。')
})

test('the next step after a cancel says whether the cancel happened', () => {
  expect(ontologyExecutionNextStep('cancelled', { cancelling: true })).toBe('这一笔已取消，不会再办，告诉用户。还要办就重新 validate。')
  expect(ontologyExecutionNextStep('succeeded', { cancelling: true })).toBe('没取消成：这一笔已经办成了。把 receipt 告诉用户，不说已取消。')
  expect(ontologyExecutionNextStep('invalid', { cancelling: true })).toBe(ontologyExecutionNextStep('invalid'))
})

test('a result has the same keys in the same order in every status', () => {
  for (const status of ONTOLOGY_EXECUTION_STATUSES) {
    const result = ontologyExecutionResultOf(ontologyExecutionOutcome({ actionId: 'library.BorrowBook', subjectId: 'M-1', mode: 'submit', status }))
    expect(Object.keys(result)).toEqual(RESULT_KEYS)
    expect(result.next).toBe(ontologyExecutionNextStep(status))
  }
})

test('a result puts evidence at the top level once per fact and source, and flattens each rule', () => {
  const result = ontologyExecutionResultOf(ontologyExecutionOutcome({
    actionId: 'library.BorrowBook',
    subjectId: 'M-1',
    mode: 'validate',
    status: 'unknown',
    reason: '没取到借阅',
    rules: [
      new OntologyRuleEvaluation({ ruleId: 'library.no_overdue_loan', subjectId: 'M-1', decision: accept(), evidence: [evidenceOf('member', 'library.MemberSource'), evidenceOf('loans', 'library.MemberSource')] }),
      new OntologyRuleEvaluation({ ruleId: 'library.within_loan_limit', subjectId: 'M-1', decision: unknown('没取到借阅', { missing: ['loans', 'limit'] }), evidence: [evidenceOf('member', 'library.MemberSource', 'd2')] }),
      new OntologyRuleEvaluation({ ruleId: 'library.card_valid', subjectId: 'M-1', decision: reject('卡过期了') }),
    ],
  }))

  expect(result.rules).toEqual([
    { rule_id: 'library.no_overdue_loan', subject_id: 'M-1', status: 'accept', reason: '', missing: [] },
    { rule_id: 'library.within_loan_limit', subject_id: 'M-1', status: 'unknown', reason: '没取到借阅', missing: ['loans', 'limit'] },
    { rule_id: 'library.card_valid', subject_id: 'M-1', status: 'reject', reason: '卡过期了', missing: [] },
  ])
  expect(result.missing).toEqual(['loans', 'limit'])
  expect(result.evidence).toEqual([
    { fact: 'member', source: 'library.MemberSource', observed_at: '2026-01-31T08:00:00.000Z', found: true, reason: '', value_digest: 'd1' },
    { fact: 'loans', source: 'library.MemberSource', observed_at: '2026-01-31T08:00:00.000Z', found: true, reason: '', value_digest: 'd1' },
  ])
})

test('a result with missing params lists their paths as missing, and wrong params change the next step', () => {
  const lacking = ontologyExecutionResultOf(ontologyExecutionOutcome({
    actionId: 'library.BorrowBook', subjectId: 'M-1', mode: 'validate', status: 'missing_input', paramErrors: [{ name: 'lines.0.sku', message: '还没给' }],
  }))
  const illegal = ontologyExecutionResultOf(ontologyExecutionOutcome({
    actionId: 'library.BorrowBook', subjectId: 'M-1', mode: 'validate', status: 'invalid', paramErrors: [{ name: 'count', message: '要填整数' }],
  }))

  expect(lacking.missing).toEqual(['lines.0.sku'])
  expect(lacking.param_errors).toEqual([{ name: 'lines.0.sku', message: '还没给' }])
  expect(illegal.missing).toEqual([])
  expect(illegal.next).toBe(ONTOLOGY_NEXT_STEP_FIX_PARAMS)
})

test('a result carries the receipt with its changes, and tells the model to pass notices on', () => {
  const result = ontologyExecutionResultOf(ontologyExecutionOutcome({
    actionId: 'library.BorrowBook', subjectId: 'M-1', mode: 'submit', status: 'succeeded', executionId: 'e1', receipt: { ref: 'LEND-1', summary: '已借出' }, notices: ['三十天内归还'], params: { book_id: 'B-1' },
  }))

  expect(result.receipt).toEqual({ ref: 'LEND-1', summary: '已借出', changes: [] })
  expect(result.next).toBe('办成了。把 receipt 告诉用户。notices 里的提醒要告诉用户。')
  expect(result).toMatchObject({ execution_id: 'e1', notices: ['三十天内归还'], params: { book_id: 'B-1' }, needs_confirmation: false })
})

test('a result of a cancel keeps the mode and words the next step for the cancel', () => {
  const result = ontologyExecutionResultOf(ontologyExecutionOutcome({ actionId: 'library.BorrowBook', subjectId: 'M-1', mode: 'cancel', status: 'submitting' }))

  expect(result.mode).toBe('cancel')
  expect(result.next).toBe('没取消成：这一笔已经在办了。稍后用 status 带 execution_id 查结果，照实告诉用户。')
})
