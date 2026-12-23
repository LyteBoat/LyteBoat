/**
 * The dock's input and its key: Enter sends, Shift+Enter breaks the line, and
 * while an answer arrives the key stops it.
 * @module @lyteboat/studio-web/client/studio-chat-composer
 */

import { useState, type KeyboardEvent, type Ref } from 'react'
import { SendIcon } from './studio-icons.tsx'

function StopIcon() {
  return <svg aria-hidden="true" fill="currentColor" viewBox="0 0 16 16"><rect height="8" rx="1.5" width="8" x="4" y="4" /></svg>
}

/**
 * Mount it per agent (`key`), so a draft stays with the agent it was written to.
 * @param awaitingContext - the request context is being read: the draft can be written, not sent.
 * @param onSend - sends the text; false when it was refused, which keeps the draft.
 */
export function StudioChatComposer({ agentName, disabled, answering, awaitingContext, onSend, onStop, placeholder, textareaRef }: {
  agentName: string
  disabled: boolean
  answering: boolean
  awaitingContext: boolean
  onSend(text: string): boolean
  onStop(): void
  placeholder: string
  textareaRef: Ref<HTMLTextAreaElement>
}) {
  const [draft, setDraft] = useState('')
  const locked = disabled || answering

  function send(): void {
    const text = draft.trim()
    if (text === '' || locked) return
    if (onSend(text)) setDraft('')
  }

  function sendOnEnter(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    send()
  }

  return (
    <div className="decision-dock-composer">
      <textarea
        aria-label={`发给 ${agentName} 的消息`}
        className="dock-textarea"
        disabled={locked}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={sendOnEnter}
        placeholder={placeholder}
        ref={textareaRef}
        rows={2}
        value={draft}
      />
      <button
        aria-label={answering ? '停止' : `发送给 ${agentName}`}
        className="dock-send-button"
        disabled={!answering && (locked || awaitingContext || draft.trim() === '')}
        onClick={answering ? onStop : send}
        title={answering ? '停止' : awaitingContext ? '正在读取请求上下文' : '发送'}
        type="button"
      >
        {answering ? <StopIcon /> : <SendIcon />}
      </button>
    </div>
  )
}
