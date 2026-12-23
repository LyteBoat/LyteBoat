/**
 * A model's answer as Markdown (CommonMark with GitHub's tables, strikes, and
 * task lists). HTML in it is shown as the text it is, never inserted.
 * @module @lyteboat/studio-web/client/studio-markdown
 */

import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

const REMARK_PLUGINS = [remarkGfm]

/** The Markdown's elements, without a wrapper; drawn again only when the text changes. */
export const StudioMarkdown = memo(function StudioMarkdown({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={REMARK_PLUGINS}>{text}</ReactMarkdown>
})
