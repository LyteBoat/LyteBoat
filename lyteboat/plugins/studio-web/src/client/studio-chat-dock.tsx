/**
 * The dock at the shell's right edge: a conversation with the selected agent.
 * It stays mounted while collapsed, so an answer keeps arriving; its left edge
 * drags its width. What it offers for an agent (request contexts, opening
 * questions, the agent's own card components) is read when it is first open on
 * that agent.
 * @module @lyteboat/studio-web/client/studio-chat-dock
 */

import { useEffect, useRef, useState } from 'react'
import type { StudioAgent } from '@lyteboat/contracts/studio'
import { STUDIO_AGENT_NO_CARD_COMPONENTS, loadStudioAgentCardComponents, type StudioAgentCardComponents } from './studio-agent-card-components.ts'
import { studioApi } from './studio-api-client.ts'
import { StudioChatComposer } from './studio-chat-composer.tsx'
import { useStudioChatConversation } from './studio-chat-conversations.tsx'
import { StudioChatHistory } from './studio-chat-history.tsx'
import { StudioChatMessageList } from './studio-chat-message-list.tsx'
import { studioChatContextOf, studioChatProfiles, studioChatQuestions, type StudioChatProfile } from './studio-chat-messages.ts'
import { StudioChatRequestContext } from './studio-chat-request-context.tsx'
import { useStudioDockResize } from './studio-dock-width.ts'
import { ChevronsRightIcon, PlusIcon } from './studio-icons.tsx'
import './studio-lyteboat-chat.css'

/** What the shell gives the dock. */
interface StudioChatDockProps {
  /** The agent to talk to; null on a page that names none. */
  agent: StudioAgent | null
  visible: boolean
  /** In CSS pixels; the shell keeps it per user. */
  width: number
  minWidth: number
  maxWidth: number
  /** Called during a drag, within `minWidth` and `maxWidth`. */
  onWidthChange(width: number): void
  /** Collapses the dock; the shell gives the focus back to its rail. */
  onClose(): void
}

/** What an agent's eval cases offer the dock. */
interface StudioChatOffers {
  agentId: string
  profiles: StudioChatProfile[]
  questions: string[]
}

const STUDIO_CHAT_IDLE_TITLE = '对话'
const STUDIO_CHAT_NO_OFFERS: StudioChatOffers = { agentId: '', profiles: [], questions: [] }

/** The first 8 characters that tell one session from another: dsh starts every id with `session-`. */
function shortStudioSessionId(sessionId: string): string {
  return sessionId.replace(/^session-/u, '').slice(0, 8)
}

/** The agent's offers, read once it is shown; none until then. */
function useStudioChatOffers(agentId: string, visible: boolean): StudioChatOffers {
  const [offers, setOffers] = useState(STUDIO_CHAT_NO_OFFERS)
  const loaded = offers.agentId === agentId
  useEffect(() => {
    if (!visible || loaded) return undefined
    let current = true
    // Without its cases the dock still talks to the agent; it only has nothing to offer.
    void studioApi.evalCases(agentId).catch(() => ({ files: [] })).then(({ files }) => {
      if (current) setOffers({ agentId, profiles: studioChatProfiles(files), questions: studioChatQuestions(files) })
    })
    return () => { current = false }
  }, [agentId, visible, loaded])
  return loaded ? offers : STUDIO_CHAT_NO_OFFERS
}

/** The agent's card components, imported again when the module's version changes. */
function useStudioAgentCardComponents(agentId: string, version: string | undefined): StudioAgentCardComponents {
  const [components, setComponents] = useState(STUDIO_AGENT_NO_CARD_COMPONENTS)
  useEffect(() => {
    setComponents(STUDIO_AGENT_NO_CARD_COMPONENTS)
    if (version === undefined) return undefined
    let current = true
    void loadStudioAgentCardComponents(agentId, version).then((loaded) => { if (current) setComponents(loaded) })
    return () => { current = false }
  }, [agentId, version])
  return components
}

/** The dock, on the pages under `/agents`, for whoever may talk to an agent. */
export function StudioChatDock({ agent, visible, width, minWidth, maxWidth, onWidthChange, onClose }: StudioChatDockProps) {
  const agentId = agent?.id ?? ''
  const title = agent === null ? STUDIO_CHAT_IDLE_TITLE : agent.name ?? agent.id
  const { resizing, startResize } = useStudioDockResize({ width, minWidth, maxWidth, onWidthChange })
  const { conversation, send, stop, reset, openSession, changeContext } = useStudioChatConversation(agentId)
  const { profiles, questions } = useStudioChatOffers(agentId, visible && agent !== null)
  const cardComponents = useStudioAgentCardComponents(agentId, agent?.cardComponents?.version)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const collapseRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!visible) return
    const textarea = textareaRef.current
    if (textarea !== null && !textarea.disabled) textarea.focus()
    else collapseRef.current?.focus()
  }, [visible])

  const { sessionId, contextChoice, typedContext } = conversation
  const requestContext = studioChatContextOf(contextChoice, typedContext, profiles)
  const busy = conversation.state !== 'idle'
  const notices = [...cardComponents.problems, ...conversation.openingError === null ? [] : [conversation.openingError]]

  function submit(text: string): boolean {
    if (busy || requestContext.error !== undefined) return false
    send(text, requestContext.context)
    return true
  }

  return (
    <aside aria-label={`${title} 对话栏`} className={`decision-dock ${visible ? '' : 'decision-dock-hidden'} ${resizing ? 'decision-dock-resizing' : ''}`}>
      <button aria-label="调整对话栏宽度" className="decision-dock-resize-handle" onPointerDown={startResize} type="button" />
      <div className="decision-dock-header">
        <div className="dock-title-group">
          <div className="decision-dock-eyebrow">{title}</div>
          {sessionId !== undefined && <div className="dock-session-context" title={`会话 ${sessionId}`}>#{shortStudioSessionId(sessionId)}</div>}
        </div>
        <div className="decision-dock-controls">
          {agent !== null && <StudioChatHistory agentId={agentId} agentName={title} disabled={busy} onPick={openSession} sessionId={sessionId} />}
          <button aria-label={`新建 ${title} 对话`} className="dock-icon-button" data-tip="新建对话" disabled={busy} onClick={reset} type="button"><PlusIcon /></button>
          <button aria-label="收起对话栏" className="dock-icon-button" data-tip="收起" onClick={onClose} ref={collapseRef} type="button"><ChevronsRightIcon /></button>
        </div>
      </div>
      {notices.length > 0 && <div className="studio-dock-notice" role="alert">{notices.join('；')}</div>}

      <StudioChatMessageList agentId={agentId} cardComponents={cardComponents} exchanges={conversation.exchanges} onSend={submit} questions={questions} />

      {agent !== null && (
        <StudioChatRequestContext
          choice={contextChoice}
          error={requestContext.error}
          onChoice={choice => changeContext({ contextChoice: choice })}
          onTyped={typed => changeContext({ typedContext: typed })}
          profiles={profiles}
          typed={typedContext}
        />
      )}
      <StudioChatComposer
        agentName={title}
        answering={conversation.state === 'answering'}
        disabled={agent === null || conversation.state === 'opening'}
        key={agentId}
        onSend={submit}
        onStop={stop}
        placeholder={agent === null ? '请先选择一个智能体' : '输入消息，按 Enter 发送'}
        textareaRef={textareaRef}
      />
    </aside>
  )
}
