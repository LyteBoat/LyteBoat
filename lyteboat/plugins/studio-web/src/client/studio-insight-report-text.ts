/**
 * A daily report's text as the 日报 tab shows it: the Markdown without its
 * own title and heading ordinals, its quote marks turned into links where the
 * report knows the turn a mark cites, and the line under the tab's title that
 * says which revision it is and how much of the day it covers.
 * @module @lyteboat/studio-web/client/studio-insight-report-text
 */

import type { StudioFlywheelReport, StudioFlywheelReportAnswer } from '@lyteboat/contracts/studio-flywheel'

const REFERENCE_HREF_PREFIX = '#flywheel-ref-'

/**
 * @param markdown - the report's text as the judge wrote it.
 * @param references - the marks the report can lead somewhere from.
 * @returns the text to render: the leading `#` title dropped (the tab has its own), the ordinal in front of each heading dropped, and each `[Q<n>]` of `references` made a link whose target {@link studioInsightReportMarkOf} reads back; any other mark stays as written.
 */
export function studioInsightReportMarkdown(markdown: string, references: StudioFlywheelReport['references']): string {
  const marks = new Set(references.map(reference => reference.ref))
  return markdown
    .replace(/^#\s+.*\n+/u, '')
    .replaceAll(/^(#{1,6})\s*(?:[一二三四五六七八九十]+[、.．]|\d+[、.．)]|[①②③④⑤⑥⑦⑧⑨⑩])\s*/gmu, '$1 ')
    .replaceAll(/\[(Q\d+)\](?!\()/gu, (written, mark: string) => (marks.has(mark) ? `[${mark}](${REFERENCE_HREF_PREFIX}${mark})` : written))
}

/** The quote mark a link of the rendered text stands for; null for any other link. */
export function studioInsightReportMarkOf(href: string | undefined): string | null {
  return href?.startsWith(REFERENCE_HREF_PREFIX) === true ? href.slice(REFERENCE_HREF_PREFIX.length) : null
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
  /** The notice of a failed attempt; null when the last attempt did not fail. */
  failure: string | null
  /** What an editor's button reads. */
  action: '生成日报' | '重新生成' | '生成中…'
}

/**
 * @param answer - the day's report and attempt as last read.
 * @param starting - whether the page has asked for a new attempt and not yet read the day again.
 * @returns the attempt's state; a failed attempt is never pending.
 */
export function studioInsightReportAttempt({ report, attempt }: StudioFlywheelReportAnswer, starting: boolean): StudioInsightReportAttempt {
  const pending = starting || attempt?.status === 'pending'
  const failed = !pending && attempt?.status === 'failed'
  const idleAction = report !== null || failed ? '重新生成' : '生成日报'
  return {
    pending,
    failure: failed ? `上次生成失败${attempt.error === undefined || attempt.error === '' ? '' : `：${attempt.error}`}` : null,
    action: pending ? '生成中…' : idleAction,
  }
}
