import { expect, test } from 'vitest'
import { FLYWHEEL_DAILY_REPORT_REF_PATTERN } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelReport, StudioFlywheelReportAnswer } from '@lyteboat/contracts/studio-flywheel'
import { isStudioInsightReportAwaited, studioInsightReportAttempt, studioInsightReportMarkdown, studioInsightReportReferenceOf, studioInsightReportSubtitle } from '../src/client/studio-insight-report-text.ts'

const REFERENCES: StudioFlywheelReport['references'] = [{ ref: 'Q1', sessionId: 's-1', turn: 2 }, { ref: 'Q12', sessionId: 's-2', turn: 1 }]

function reportOf(overrides: Partial<StudioFlywheelReport> = {}): StudioFlywheelReport {
  return {
    day: '2026-12-14', revision: 2, markdown: '## 概况\n', outdated: false, references: REFERENCES,
    coverage: { requestCount: 50, evaluatedTurns: 40, scoredTurns: 38, unfinishedTurns: 0 }, generatedAt: 1,
    ...overrides,
  }
}

test('a report\'s text loses its own title and the ordinal in front of each heading', () => {
  const written = '# 日报 2026-12-14\n\n## 一、概况\n今天 40 轮。\n\n### 2. 问题\n- 三、这一行不是标题\n\n## ③ 建议\n## 4) 其他\n'

  expect(studioInsightReportMarkdown(written, [])).toBe('## 概况\n今天 40 轮。\n\n### 问题\n- 三、这一行不是标题\n\n## 建议\n## 其他\n')
})

test('a report\'s text keeps a `#` title that is not its first line', () => {
  expect(studioInsightReportMarkdown('概况\n\n# 附录\n', [])).toBe('概况\n\n# 附录\n')
})

test('a quote mark becomes a link when the report knows the turn it cites', () => {
  const text = studioInsightReportMarkdown('用户问了两次 [Q1]，另见 [Q12]。', REFERENCES)

  expect(text).toBe('用户问了两次 [Q1](#flywheel-ref-Q1)，另见 [Q12](#flywheel-ref-Q12)。')
  expect(studioInsightReportReferenceOf('#flywheel-ref-Q12', REFERENCES)).toEqual({ ref: 'Q12', sessionId: 's-2', turn: 1 })
  expect(REFERENCES.every(reference => FLYWHEEL_DAILY_REPORT_REF_PATTERN.test(reference.ref))).toBe(true)
})

test('a quote mark stays as written when the report has no reference for it, or when it already is a link', () => {
  expect(studioInsightReportMarkdown('见 [Q3]，以及 [Q1](https://example.test/q1)。', REFERENCES)).toBe('见 [Q3]，以及 [Q1](https://example.test/q1)。')
  expect(studioInsightReportMarkdown('过了保留期 [Q1]。', [])).toBe('过了保留期 [Q1]。')
})

test('a link of the text stands for a reference only when it is one the text made for a mark the report knows', () => {
  expect(studioInsightReportReferenceOf('https://example.test/#flywheel-ref-Q1', REFERENCES)).toBeNull()
  expect(studioInsightReportReferenceOf('#flywheel-ref-Q3', REFERENCES)).toBeNull()
  expect(studioInsightReportReferenceOf('#flywheel-ref-Q1', [])).toBeNull()
  expect(studioInsightReportReferenceOf('#other', REFERENCES)).toBeNull()
  expect(studioInsightReportReferenceOf(undefined, REFERENCES)).toBeNull()
})

test('the line beside the title gives the revision and the judged turns, and the unfinished ones only when there are some', () => {
  expect(studioInsightReportSubtitle(reportOf())).toBe('第 2 版 · 已评 38 / 40 轮')
  expect(studioInsightReportSubtitle(reportOf({ revision: 3, coverage: { requestCount: null, evaluatedTurns: 40, scoredTurns: 31, unfinishedTurns: 6 } }))).toBe('第 3 版 · 已评 31 / 40 轮 · 还有 6 轮没评完')
  expect(studioInsightReportSubtitle(reportOf({ coverage: null }))).toBe('第 2 版')
})

const NOTHING: StudioFlywheelReportAnswer = { report: null, attempt: null, latestRevision: 0, served: true }

test('a day without a report or an attempt offers to write one', () => {
  expect(studioInsightReportAttempt(NOTHING, false)).toEqual({ pending: false, waiting: false, failure: null, action: '生成日报' })
})

test('a day with a report offers to write it again', () => {
  expect(studioInsightReportAttempt({ ...NOTHING, report: reportOf(), latestRevision: 2 }, false)).toEqual({ pending: false, waiting: false, failure: null, action: '重新生成' })
})

test('a pending attempt, or one the page has just asked for, is under way and offers nothing', () => {
  const pending: StudioFlywheelReportAnswer = { report: reportOf(), attempt: { revision: 3, status: 'pending' }, latestRevision: 3, served: true }

  expect(studioInsightReportAttempt(pending, false)).toEqual({ pending: true, waiting: false, failure: null, action: '生成中…' })
  expect(studioInsightReportAttempt(NOTHING, true)).toEqual({ pending: true, waiting: false, failure: null, action: '生成中…' })
  expect(isStudioInsightReportAwaited(pending)).toBe(true)
})

test('a pending attempt waits in the queue, and is not read again on a timer, while no scoring process serves the agent', () => {
  const queued: StudioFlywheelReportAnswer = { report: null, attempt: { revision: 1, status: 'pending' }, latestRevision: 1, served: false }

  expect(studioInsightReportAttempt(queued, false)).toEqual({ pending: true, waiting: true, failure: null, action: '排队中…' })
  expect(isStudioInsightReportAwaited(queued)).toBe(false)
  expect(isStudioInsightReportAwaited({ ...NOTHING, served: false })).toBe(false)
  expect(isStudioInsightReportAwaited({ ...queued, attempt: { revision: 1, status: 'failed' }, served: true })).toBe(false)
})

test('a failed attempt is not under way: it says why in the page\'s own words, chosen by the failure\'s code, and offers to write the report again', () => {
  const failed: StudioFlywheelReportAnswer = { report: null, attempt: { revision: 1, status: 'failed', errorCode: 'provider_error' }, latestRevision: 1, served: true }

  expect(studioInsightReportAttempt(failed, false)).toEqual({ pending: false, waiting: false, failure: '上次生成失败：模型服务出错', action: '重新生成' })
  expect(studioInsightReportAttempt({ ...failed, report: reportOf() }, false).action).toBe('重新生成')
  expect(studioInsightReportAttempt({ ...failed, attempt: { revision: 1, status: 'failed', errorCode: 'expired' } }, false).failure).toBe('上次生成失败：排队太久，任务已过期')
})

test('a failed attempt shows the scoring process\'s own words after the reason only when the reader was given them', () => {
  const failed: StudioFlywheelReportAnswer = { report: null, attempt: { revision: 1, status: 'failed', errorCode: 'invalid_output', error: 'the model wrote an empty report' }, latestRevision: 1, served: true }

  expect(studioInsightReportAttempt(failed, false).failure).toBe('上次生成失败：模型没有写出可用的日报（the model wrote an empty report）')
  expect(studioInsightReportAttempt({ ...failed, attempt: { revision: 1, status: 'failed', errorCode: 'invalid_output' } }, false).failure).toBe('上次生成失败：模型没有写出可用的日报')
})

test('a failed attempt whose code the page has no words for says only that it failed, and the scoring process\'s words when given', () => {
  const failed: StudioFlywheelReportAnswer = { report: null, attempt: { revision: 1, status: 'failed' }, latestRevision: 1, served: true }

  expect(studioInsightReportAttempt(failed, false).failure).toBe('上次生成失败')
  expect(studioInsightReportAttempt({ ...failed, attempt: { revision: 1, status: 'failed', errorCode: 'new_code' } }, false).failure).toBe('上次生成失败')
  expect(studioInsightReportAttempt({ ...failed, attempt: { revision: 1, status: 'failed', errorCode: 'new_code', error: 'boom' } }, false).failure).toBe('上次生成失败：boom')
})

test('a failed attempt the page is replacing is under way again and shows no failure', () => {
  const failed: StudioFlywheelReportAnswer = { report: null, attempt: { revision: 1, status: 'failed', errorCode: 'provider_error' }, latestRevision: 1, served: true }

  expect(studioInsightReportAttempt(failed, true)).toEqual({ pending: true, waiting: false, failure: null, action: '生成中…' })
})
