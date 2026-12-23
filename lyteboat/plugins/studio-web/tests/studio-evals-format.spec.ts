import { expect, test } from 'vitest'
import type { StudioEvalCaseFile, StudioEvalRun } from '@lyteboat/contracts/studio'
import {
  formatStudioEvalAge, formatStudioEvalDuration, studioEvalFilePassRate, studioEvalLatestFullRun, studioEvalPassRate, studioEvalRunFiles, studioEvalRunProgress,
} from '../src/client/studio-evals-format.ts'

const NOW = Date.UTC(2026, 0, 31, 12)
const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

function evalRun(overrides: Partial<StudioEvalRun> = {}): StudioEvalRun {
  return { runId: 'run-1', agentId: 'finance', status: 'passed', mode: 'real', startedAt: NOW, cases: { total: 4, passed: 3, done: 4 }, ...overrides }
}

function caseFile(file: string, ...ids: string[]): StudioEvalCaseFile {
  return { file, cases: ids.map(id => ({ id, turns: [{ message: 'hi', expect: {} }] })) }
}

test('a pass rate is the share of passed cases when the run is written', () => {
  expect(studioEvalPassRate(evalRun())).toBe(0.75)
  expect(studioEvalPassRate(evalRun({ status: 'failed', cases: { total: 2, passed: 0, done: 2 } }))).toBe(0)
})

test('a pass rate is absent when the run has no results', () => {
  for (const status of ['running', 'error', 'stopped', 'interrupted', 'incomplete'] as const) {
    expect(studioEvalPassRate(evalRun({ status }))).toBeNull()
  }
})

test('a pass rate is 0 when a written run has no cases', () => {
  expect(studioEvalPassRate(evalRun({ cases: { total: 0, passed: 0, done: 0 } }))).toBe(0)
})

test('a run progress stays between 0 and 1 when the total is unknown or passed', () => {
  expect(studioEvalRunProgress(evalRun({ cases: { total: 4, passed: 0, done: 1 } }))).toBe(0.25)
  expect(studioEvalRunProgress(evalRun({ cases: { passed: 0, done: 3 } }))).toBe(0)
  expect(studioEvalRunProgress(evalRun({ cases: { total: 2, passed: 0, done: 3 } }))).toBe(1)
})

test('a duration carries its seconds into minutes when it rounds up to one', () => {
  expect(formatStudioEvalDuration(12_400)).toBe('12.4s')
  expect(formatStudioEvalDuration(125_000)).toBe('2m 5s')
  expect(formatStudioEvalDuration(119_800)).toBe('2m')
  expect(formatStudioEvalDuration(undefined)).toBe('—')
})

test('an age moves to the next unit at its boundary', () => {
  expect(formatStudioEvalAge(NOW - MINUTE_MS + 1, NOW)).toBe('刚刚')
  expect(formatStudioEvalAge(NOW - MINUTE_MS, NOW)).toBe('1 分钟前')
  expect(formatStudioEvalAge(NOW - 60 * MINUTE_MS, NOW)).toBe('1 小时前')
  expect(formatStudioEvalAge(NOW - DAY_MS, NOW)).toBe('1 天前')
  expect(formatStudioEvalAge(NOW - 7 * DAY_MS, NOW)).toBe('1 周前')
  expect(formatStudioEvalAge(NOW - 30 * DAY_MS, NOW)).toBe(new Date(NOW - 30 * DAY_MS).toLocaleDateString())
})

test('a run covers every file with cases when it asked for none', () => {
  const files = [caseFile('evals/a.yml', 'a1', 'a2'), caseFile('evals/b.yml', 'b1'), caseFile('evals/broken.yml')]
  expect(studioEvalRunFiles(evalRun(), files)).toEqual(['evals/a.yml', 'evals/b.yml'])
  expect(studioEvalRunFiles(evalRun({ caseIds: ['b1'] }), files)).toEqual(['evals/b.yml'])
  expect(studioEvalRunFiles(evalRun({ caseIds: ['deleted'] }), files)).toEqual([])
})

test('the latest full run skips trials and runs without results', () => {
  const full = evalRun({ runId: 'full' })
  expect(studioEvalLatestFullRun([evalRun({ status: 'running' }), evalRun({ caseIds: ['a1'] }), full])).toBe(full)
  expect(studioEvalLatestFullRun([evalRun({ status: 'stopped' })])).toBeUndefined()
})

test('a file has the pass rate of its own cases, and none when the run had none of them', () => {
  const results = [['a1', false], ['a2', false], ['b1', true]].map(([caseId, pass]) => ({ caseId: String(caseId), pass: pass === true, turns: [] }))
  expect(studioEvalFilePassRate(caseFile('evals/a.yml', 'a1', 'a2'), results)).toBe(0)
  expect(studioEvalFilePassRate(caseFile('evals/b.yml', 'b1', 'b2'), results)).toBe(1)
  expect(studioEvalFilePassRate(caseFile('evals/new.yml', 'c1'), results)).toBeNull()
})
