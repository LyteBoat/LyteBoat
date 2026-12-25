import { expect, test } from 'vitest'
import { FLYWHEEL_DAILY_REPORT_REF_PATTERN } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelReport, StudioFlywheelReportAnswer } from '@lyteboat/contracts/studio-flywheel'
import { studioInsightReportAttempt, studioInsightReportMarkOf, studioInsightReportMarkdown, studioInsightReportSubtitle } from '../src/client/studio-insight-report-text.ts'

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
  expect(studioInsightReportMarkOf('#flywheel-ref-Q12')).toBe('Q12')
  expect(REFERENCES.every(reference => FLYWHEEL_DAILY_REPORT_REF_PATTERN.test(reference.ref))).toBe(true)
})

test('a quote mark stays as written when the report has no reference for it, or when it already is a link', () => {
  expect(studioInsightReportMarkdown('见 [Q3]，以及 [Q1](https://example.test/q1)。', REFERENCES)).toBe('见 [Q3]，以及 [Q1](https://example.test/q1)。')
  expect(studioInsightReportMarkdown('过了保留期 [Q1]。', [])).toBe('过了保留期 [Q1]。')
})

test('a link of the text stands for a quote mark only when it is one the text made', () => {
  expect(studioInsightReportMarkOf('https://example.test/#flywheel-ref-Q1')).toBeNull()
  expect(studioInsightReportMarkOf('#other')).toBeNull()
  expect(studioInsightReportMarkOf(undefined)).toBeNull()
})

test('the line beside the title gives the revision and the judged turns, and the unfinished ones only when there are some', () => {
  expect(studioInsightReportSubtitle(reportOf())).toBe('第 2 版 · 已评 38 / 40 轮')
  expect(studioInsightReportSubtitle(reportOf({ revision: 3, coverage: { requestCount: null, evaluatedTurns: 40, scoredTurns: 31, unfinishedTurns: 6 } }))).toBe('第 3 版 · 已评 31 / 40 轮 · 还有 6 轮没评完')
  expect(studioInsightReportSubtitle(reportOf({ coverage: null }))).toBe('第 2 版')
})

test('a day without a report or an attempt offers to write one', () => {
  expect(studioInsightReportAttempt({ report: null, attempt: null, latestRevision: 0 }, false)).toEqual({ pending: false, failure: null, action: '生成日报' })
})

test('a day with a report offers to write it again', () => {
  expect(studioInsightReportAttempt({ report: reportOf(), attempt: null, latestRevision: 2 }, false)).toEqual({ pending: false, failure: null, action: '重新生成' })
})

test('a pending attempt, or one the page has just asked for, is under way and offers nothing', () => {
  const pending: StudioFlywheelReportAnswer = { report: reportOf(), attempt: { revision: 3, status: 'pending' }, latestRevision: 3 }

  expect(studioInsightReportAttempt(pending, false)).toEqual({ pending: true, failure: null, action: '生成中…' })
  expect(studioInsightReportAttempt({ report: null, attempt: null, latestRevision: 0 }, true)).toEqual({ pending: true, failure: null, action: '生成中…' })
})

test('a failed attempt is not under way: it shows its reason and offers to write the report again, with or without an older report', () => {
  const failed: StudioFlywheelReportAnswer = { report: null, attempt: { revision: 1, status: 'failed', error: 'the model answered no report' }, latestRevision: 1 }

  expect(studioInsightReportAttempt(failed, false)).toEqual({ pending: false, failure: '上次生成失败：the model answered no report', action: '重新生成' })
  expect(studioInsightReportAttempt({ ...failed, report: reportOf() }, false)).toEqual({ pending: false, failure: '上次生成失败：the model answered no report', action: '重新生成' })
  expect(studioInsightReportAttempt({ ...failed, attempt: { revision: 1, status: 'failed' } }, false).failure).toBe('上次生成失败')
})

test('a failed attempt the page is replacing is under way again and shows no failure', () => {
  const failed: StudioFlywheelReportAnswer = { report: null, attempt: { revision: 1, status: 'failed', error: 'timeout' }, latestRevision: 1 }

  expect(studioInsightReportAttempt(failed, true)).toEqual({ pending: true, failure: null, action: '生成中…' })
})
