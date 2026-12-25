/**
 * How a daily report's text cites its sample turns: a mark in square
 * brackets (`[Q3]`), or several in one pair (`[Q1、Q3]`). Reading a text
 * keeps the marks the material holds, takes out the ones it does not, and
 * leaves every other bracket as it is.
 * @module @lyteboat/flywheel-judge/report-citations
 */

import { FLYWHEEL_DAILY_REPORT_REF_PATTERN } from '@lyteboat/contracts/flywheel'

/** A pair of square brackets with no bracket inside. */
const BRACKETED = /\[([^[\]]*)\]/gu

/** What separates several marks written in one pair of brackets. */
const MARK_SEPARATOR = /[\s,，、;；]+/u

/**
 * @param text - the report as the model wrote it.
 * @param knownRefs - the marks of the samples the model was shown.
 * @returns the text with every bracket of marks rewritten as one bracket per known mark (an unknown mark is removed, bracket and all), and the known marks the text cites, each once, in the order first cited.
 */
export function readFlywheelReportCitations(text: string, knownRefs: ReadonlySet<string>): { markdown: string; citedRefs: string[] } {
  const citedRefs = new Set<string>()
  const markdown = text.replace(BRACKETED, (bracket: string, inner: string) => {
    const marks = inner.split(MARK_SEPARATOR).filter(mark => mark !== '')
    if (marks.length === 0 || !marks.every(mark => FLYWHEEL_DAILY_REPORT_REF_PATTERN.test(mark))) return bracket
    const known = marks.filter(mark => knownRefs.has(mark))
    for (const mark of known) citedRefs.add(mark)
    return known.map(mark => `[${mark}]`).join('')
  })
  return { markdown, citedRefs: [...citedRefs] }
}
