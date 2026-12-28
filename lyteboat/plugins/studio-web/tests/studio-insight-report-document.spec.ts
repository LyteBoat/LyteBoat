import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom'
import { expect, test } from 'vitest'
import type { StudioFlywheelReport } from '@lyteboat/contracts/studio-flywheel'
import { studioInsightReportDocument } from '../src/client/studio-insight-report-document.ts'

const REFERENCES: StudioFlywheelReport['references'] = [{ ref: 'Q1', sessionId: 's 1', turn: 2 }]

/** The report's text as the 日报 tab's HTML. */
function htmlOf(markdown: string, references = REFERENCES): string {
  return renderToStaticMarkup(createElement(StaticRouter, { location: '/business' }, studioInsightReportDocument('help desk', markdown, references)))
}

/** The targets of every link and image of some HTML. */
function targetsIn(html: string): string[] {
  return [...html.matchAll(/(?:href|src)="([^"]*)"/gu)].map(match => match[1] ?? '')
}

test('a quote mark the report has a turn for is a link to that turn of the session page, written as the mark in brackets', () => {
  const html = htmlOf('## 概况\n\n用户问了两次 [Q1]。')

  expect(html).toMatch(/用户问了两次 <a class="flywheel-ref" href="\/agents\/help%20desk\/sessions\?session=s\+1&amp;turn=2"[^>]*>\[Q1\]<\/a>。/u)
  expect(targetsIn(html)).toEqual(['/agents/help%20desk/sessions?session=s+1&amp;turn=2'])
})

test('a link the text wrote itself shows as its plain text, whether inline, by reference, or a bare address', () => {
  const html = htmlOf('另见 [官方通知](https://evil.example/y) 和 [公告][n]，以及 www.evil.example 与 <https://evil.example/z>。\n\n[n]: https://evil.example/n')

  expect(targetsIn(html)).toEqual([])
  expect(html).not.toContain('<a')
  expect(html).toContain('另见 官方通知 和 公告，以及 www.evil.example 与 https://evil.example/z。')
})

test('a link the text wrote around a quote mark is no link and does not look like a quote', () => {
  const html = htmlOf('用户说 [Q1]，另见 [Q1](https://evil.example/x) 和 [Q7](https://evil.example/q7)。')

  expect(targetsIn(html)).toEqual(['/agents/help%20desk/sessions?session=s+1&amp;turn=2'])
  expect(html.match(/flywheel-ref/gu)).toHaveLength(1)
  expect(html).toContain('另见 Q1 和 Q7。')
})

test('a quote mark the report has no turn for stays text, also when the text defines a link for it', () => {
  const html = htmlOf('见 [Q7]。\n\n[Q7]: https://evil.example/q7')

  expect(targetsIn(html)).toEqual([])
  expect(html).toContain('见 Q7。')
})

test('an image shows as its alt text and raw HTML as text, so the page asks no other site for anything', () => {
  const html = htmlOf('![趋势图](https://evil.example/pixel.png)\n\n<img src="https://evil.example/raw.png"> <a href="https://evil.example/raw">点这里</a>')

  expect(targetsIn(html)).toEqual([])
  expect(html).not.toContain('<img')
  expect(html).toContain('趋势图')
  expect(html).toContain('&lt;a href=')
})

test('a report past its retention, with no reference left, renders its marks as text', () => {
  expect(htmlOf('过了保留期 [Q1]。', [])).toBe('<p>过了保留期 [Q1]。</p>')
})
