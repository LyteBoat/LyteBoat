/**
 * A daily report's text as the 日报 tab draws it. A model wrote the text and
 * it quotes what end users said, so it is rendered as untrusted Markdown:
 * the only links are the ones the Studio makes of the quote marks the report
 * has a turn for, each leading to that turn's session page. Any other link
 * the text holds shows as its plain text, and an image as its alt text, so
 * nothing in the text leaves the Studio or looks like a quote.
 * @module @lyteboat/studio-web/client/studio-insight-report-document
 */

import { Fragment, createElement, type ReactElement } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import { Link } from 'react-router-dom'
import remarkGfm from 'remark-gfm'
import type { StudioFlywheelReport } from '@lyteboat/contracts/studio-flywheel'
import { studioInsightTurnPath } from './studio-insight-format.ts'
import { studioInsightReportMarkdown, studioInsightReportReferenceOf } from './studio-insight-report-text.ts'

const REMARK_PLUGINS = [remarkGfm]

/**
 * @param agentId - the agent the report is about.
 * @param markdown - the report's text as the judge wrote it.
 * @param references - the quote marks the report has a turn for.
 * @returns the text's elements; it must be rendered under a router, which the quote links need.
 */
export function studioInsightReportDocument(agentId: string, markdown: string, references: StudioFlywheelReport['references']): ReactElement {
  const components: Components = {
    a: ({ href, children }) => {
      const reference = studioInsightReportReferenceOf(href, references)
      if (reference === null) return createElement(Fragment, null, children)
      // The brackets and the mark stay three text nodes: the browser places the glyphs of one joined node a fraction of a pixel differently.
      return createElement(Link, { className: 'flywheel-ref', to: studioInsightTurnPath(agentId, reference.sessionId, reference.turn) }, '[', reference.ref, ']')
    },
    img: ({ alt }) => createElement(Fragment, null, alt),
  }
  return createElement(ReactMarkdown, { components, remarkPlugins: REMARK_PLUGINS }, studioInsightReportMarkdown(markdown, references))
}
