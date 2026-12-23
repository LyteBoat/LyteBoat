import { expect, test } from 'vitest'
import type { StudioEvalCaseResult, StudioEvalCompareCase } from '@lyteboat/contracts/studio'
import { studioEvalCheckLabel, studioEvalCheckNote, studioEvalCheckTally, studioEvalExpectRows, studioEvalFailingChecks } from '../src/client/studio-evals-check-copy.ts'

const FAILED_TOOLS = { check: 'tools.called', expected: ['a'], actual: [], pass: false }
const OBSERVED = { skill: null, tools: [], cards: [], outcome: 'completed', text: '', modelRequests: 1 } as const

function caseResult(turnCount: number): StudioEvalCaseResult {
  const turns = Array.from({ length: turnCount }, (_, index) => ({ turn: index + 1, message: 'hi', observed: { ...OBSERVED, tools: [], cards: [] }, checks: [FAILED_TOOLS, { ...FAILED_TOOLS, check: 'skill', pass: true }], pass: false }))
  return { caseId: 'c', pass: false, turns }
}

function compareCase(caseId: string, turnCount: number): StudioEvalCompareCase {
  return {
    caseId, turnCount, message: '', aPass: true, bPass: false, aPassedTurns: 1, bPassedTurns: 0, divergedAtTurn: 1, status: 'regressed', aFailingChecks: [], bFailingChecks: [],
  }
}

test('a check label names the turn when the id carries one', () => {
  expect(studioEvalCheckLabel('text.includes')).toBe('回答包含')
  expect(studioEvalCheckLabel('T2/tools.called')).toBe('第 2 轮 调用工具')
})

test('a check label is the id itself when the check is unknown', () => {
  expect(studioEvalCheckLabel('tools.order')).toBe('tools.order')
  expect(studioEvalCheckLabel('T3/tools.order')).toBe('第 3 轮 tools.order')
})

test('a check note cuts a value when it is long', () => {
  expect(studioEvalCheckNote({ check: 'skill', expected: 'pay', actual: null, pass: false })).toBe('期望 "pay"，实际 null')
  const note = studioEvalCheckNote({ check: 'text.includes', expected: ['退款'], actual: '长'.repeat(500), pass: false })
  expect(note.endsWith('…')).toBe(true)
  expect(note.length).toBeLessThan(230)
})

test('expect rows list one row per check when a turn expects several things', () => {
  const rows = studioEvalExpectRows({ skill: null, tools: { called: ['a', 'b'], not_called: [] }, cards: { count: 0 }, outcome: 'rejected', model_requests: { max: 3 } })
  expect(rows).toEqual([
    { check: 'skill', expected: '（不选技能）' },
    { check: 'tools.called', expected: 'a、b' },
    { check: 'tools.not_called', expected: '（无）' },
    { check: 'cards.count', expected: '0 张' },
    { check: 'outcome', expected: '准入拦截' },
    { check: 'model_requests', expected: '最多 3 次' },
  ])
  expect(studioEvalExpectRows({})).toEqual([])
})

test('failing checks name the turn when the case has several', () => {
  expect(studioEvalFailingChecks(caseResult(1))).toEqual(['tools.called'])
  expect(studioEvalFailingChecks(caseResult(2))).toEqual(['T1/tools.called', 'T2/tools.called'])
})

test('a check tally counts each side on its own when runs are compared', () => {
  const answer = {
    cases: [compareCase('one', 1), compareCase('two', 1), compareCase('multi', 2)],
    changes: [
      { case: 'one', turn: 1, check: 'skill', before: 'fail', after: 'pass' },
      { case: 'one', turn: 1, check: 'tools.called', before: 'pass', after: 'fail' },
      { case: 'two', turn: 1, check: 'tools.called', before: 'absent', after: 'fail' },
      { case: 'multi', turn: 2, check: 'tools.called', before: 'pass', after: 'fail' },
    ] as const,
  }
  const comparison = { cases: answer.cases, changes: [...answer.changes] }
  expect(studioEvalCheckTally(comparison, 'b')).toEqual([{ checkId: 'tools.called', count: 2 }, { checkId: 'T2/tools.called', count: 1 }])
  expect(studioEvalCheckTally(comparison, 'a')).toEqual([{ checkId: 'skill', count: 1 }])
})

test('a check tally leaves out a case only one run has', () => {
  const comparison = {
    cases: [compareCase('both', 1), { ...compareCase('gone', 1), status: 'only_a' as const }, { ...compareCase('new', 1), status: 'only_b' as const }],
    changes: [
      { case: 'both', turn: 1, check: 'skill', before: 'fail' as const, after: 'pass' as const },
      { case: 'gone', turn: 1, check: 'skill', before: 'fail' as const, after: 'absent' as const },
      { case: 'new', turn: 1, check: 'skill', before: 'absent' as const, after: 'fail' as const },
    ],
  }
  expect(studioEvalCheckTally(comparison, 'a')).toEqual([{ checkId: 'skill', count: 1 }])
  expect(studioEvalCheckTally(comparison, 'b')).toEqual([])
})
