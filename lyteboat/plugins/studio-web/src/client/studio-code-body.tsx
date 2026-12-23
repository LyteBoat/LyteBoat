/**
 * A block of code or text with a copy button floating at its top right (a
 * SKILL.md, a tool's parameters). The button copies
 * `value`, which may differ from what the block shows (an empty file shows a
 * note, and copies nothing). The copy button and the copy itself serve other
 * places that copy an id; the download of a text as a file serves the pages
 * that export one (a session's raw log, a run's detail).
 * @module @lyteboat/studio-web/client/studio-code-body
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CheckIcon, CopyIcon } from './studio-icons.tsx'

const STUDIO_COPIED_MS = 1200
/** How long a download's object URL outlives the click that starts it. */
const STUDIO_DOWNLOAD_URL_TTL_MS = 1000

/** Put `value` on the clipboard; rejects when the browser refuses. */
export async function copyStudioText(value: string): Promise<void> {
  // The Clipboard API exists only in a secure context; a Studio served over plain
  // HTTP on an internal host copies through a hidden textarea instead.
  if (window.isSecureContext) {
    await navigator.clipboard.writeText(value)
    return
  }
  const textarea = document.createElement('textarea')
  textarea.value = value
  textarea.setAttribute('readonly', 'true')
  textarea.style.position = 'absolute'
  textarea.style.left = '-9999px'
  document.body.appendChild(textarea)
  textarea.select()
  document.execCommand('copy')
  document.body.removeChild(textarea)
}

/**
 * Hand the browser `text` as a file to save.
 * @param filename - the name the browser offers (`<sessionId>.jsonl`).
 * @param text - the file's content.
 * @param mime - its media type (`application/json`).
 */
export function downloadStudioFile(filename: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), STUDIO_DOWNLOAD_URL_TTL_MS)
}

/** An icon button that copies `value` and shows a check mark for a moment; `title` names what it copies (`会话 ID`). */
export function StudioCopyButton({ value, title }: { value: string; title: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const copy = async (): Promise<void> => {
    try {
      await copyStudioText(value)
    } catch {
      // The browser refused the copy (a permission prompt dismissed): the button keeps offering it.
      setCopied(false)
      return
    }
    setCopied(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), STUDIO_COPIED_MS)
  }

  const label = copied ? '已复制' : `复制${title}`
  return (
    <button aria-label={label} className={`icon-action-button ${copied ? 'copied' : ''}`} onClick={() => void copy()} title={label} type="button">
      {copied ? <CheckIcon /> : <CopyIcon />}
    </button>
  )
}

/** A code block whose copy button copies `value`; `className` adds how it fills its place (`code-body-fill`). */
export function StudioCodeBody({ value, className = '', children }: { value: string; className?: string; children: ReactNode }) {
  return (
    <div className={`code-body ${className}`}>
      <div className="code-body-actions">
        <StudioCopyButton title="内容" value={value} />
      </div>
      {children}
    </div>
  )
}
