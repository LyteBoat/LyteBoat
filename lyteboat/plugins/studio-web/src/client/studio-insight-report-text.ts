/**
 * A daily report's text as the 日报 tab shows it: the Markdown without its
 * own title and heading ordinals, its quote marks turned into links where the
 * report knows the turn a mark cites, the line under the tab's title that
 * says which revision it is and how much of the day it covers, and what the
 * tab says of the attempt after the newest report.
 * @module @lyteboat/studio-web/client/studio-insight-report-text
 */

import type { StudioFlywheelReport, StudioFlywheelReportAnswer } from '@lyteboat/contracts/studio-flywheel'
import { studioInsightReportFailureText } from './studio-insight-error-copy.ts'

const REFERENCE_HREF_PREFIX = '#flywheel-ref-'

/**
 * @param markdown - the report's text as the judge wrote it.
 * @param references - the marks the report can lead somewhere from.
 * @returns the text to render: the leading `#` title dropped (the tab has its own), the ordinal in front of each heading dropped, and each `[Q<n>]` of `references` made a link whose target {@link studioInsightReportReferenceOf} reads back; any other mark stays as written.
 */
export function studioInsightReportMarkdown(markdown: string, references: StudioFlywheelReport['references']): string {
  const marks = new Set(references.map(reference => reference.ref))
  return markdown
    .replace(/^#\s+.*\n+/u, '')
    .replaceAll(/^(#{1,6})\s*(?:[一二三四五六七八九十]+[、.．]|\d+[、.．)]|[①②③④⑤⑥⑦⑧⑨⑩])\s*/gmu, '$1 ')
    .replaceAll(/\[(Q\d+)\](?!\()/gu, (written, mark: string) => (marks.has(mark) ? `[${mark}](${REFERENCE_HREF_PREFIX}${mark})` : written))
}

/**
 * @param href - the target of a link of the rendered text.
 * @param references - the marks the report can lead somewhere from.
 * @returns the reference the link stands for: only a target {@link studioInsightReportMarkdown} writes, for a mark of `references`. Null for every other link, which the tab then shows as plain text.
 */
export function studioInsightReportReferenceOf(href: string | undefined, references: StudioFlywheelReport['references']): StudioFlywheelReport['references'][number] | null {
  if (href?.startsWith(REFERENCE_HREF_PREFIX) !== true) return null
  const mark = href.slice(REFERENCE_HREF_PREFIX.length)
  return references.find(reference => reference.ref === mark) ?? null
}

/** The line beside the tab's title: 「第 2 版 · 已评 38 / 40 轮 · 还有 2 轮没评完」; the coverage is left out when the report has none. */
export function studioInsightReportSubtitle({ revision, coverage }: StudioFlywheelReport): string {
  return [
    `第 ${String(revision)} 版`,
    ...coverage === null ? [] : [`已评 ${String(coverage.scoredTurns)} / ${String(coverage.evaluatedTurns)} 轮`],
    ...coverage !== null && coverage.unfinishedTurns > 0 ? [`还有 ${String(coverage.unfinishedTurns)} 轮没评完`] : [],
  ].join(' · ')
}

/** What the tab shows of the attempt made after the newest report. */
interface StudioInsightReportAttempt {
  /** An attempt is queued or being written. */
  pending: boolean
  /** The pending attempt has no scoring process to write it: it stays queued until one runs, and reading the day again changes nothing. */
  waiting: boolean
  /** The notice of a failed attempt; null when the last attempt did not fail. */
  failure: string | null
  /** What an editor's button reads. */
  action: '生成日报' | '重新生成' | '生成中…' | '排队中…'
}

/** What the tab says while a queued attempt has no scoring process to write it. */
export const STUDIO_INSIGHT_REPORT_WAITING_NOTICE = '日报已排队，评分服务没有运行，服务启动后会接着生成。'

/** The notice of a failed attempt: the reason its code names, and after it the scoring process's own words when the reader was given them. */
function failureNotice(errorCode: string | undefined, error: string | undefined): string {
  const reason = studioInsightReportFailureText(errorCode)
  const detail = error === undefined || error === '' ? null : error
  if (reason === null) return detail === null ? '上次生成失败' : `上次生成失败：${detail}`
  return detail === null ? `上次生成失败：${reason}` : `上次生成失败：${reason}（${detail}）`
}

/**
 * @param answer - the day's report and attempt as last read.
 * @param starting - whether the page has asked for a new attempt and not yet read the day again.
 * @returns the attempt's state; a failed attempt is never pending, and an attempt the page has just asked for is not waiting.
 */
export function studioInsightReportAttempt({ report, attempt, served }: StudioFlywheelReportAnswer, starting: boolean): StudioInsightReportAttempt {
  const pending = starting || attempt?.status === 'pending'
  const waiting = !starting && attempt?.status === 'pending' && !served
  const failed = !pending && attempt?.status === 'failed'
  const idleAction = report !== null || failed ? '重新生成' : '生成日报'
  const pendingAction = waiting ? '排队中…' : '生成中…'
  return {
    pending,
    waiting,
    failure: failed ? failureNotice(attempt.errorCode, attempt.error) : null,
    action: pending ? pendingAction : idleAction,
  }
}

/** Whether the tab reads the day again on a timer: while an attempt is pending and a scoring process is there to end it. */
export function isStudioInsightReportAwaited({ attempt, served }: StudioFlywheelReportAnswer): boolean {
  return attempt?.status === 'pending' && served
}
