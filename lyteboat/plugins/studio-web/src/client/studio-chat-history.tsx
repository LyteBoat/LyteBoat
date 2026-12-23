/**
 * The dock header's 「历史会话」 menu: the signed-in user's newest test sessions
 * with this agent. Picking one brings it back into the dock.
 * @module @lyteboat/studio-web/client/studio-chat-history
 */

import { useCallback, useEffect } from 'react'
import type { StudioSessionSummary } from '@lyteboat/contracts/studio'
import { studioApi } from './studio-api-client.ts'
import { useStudioAuth } from './studio-auth-context.tsx'
import { useStudioCall } from './studio-call-state.ts'
import { HistoryIcon } from './studio-icons.tsx'
import { useStudioPopoverMenu } from './studio-popover-menu.ts'
import { formatStudioRelativeTime } from './studio-relative-time.ts'

const STUDIO_CHAT_HISTORY_LIMIT = 20

interface StudioChatHistoryProps {
  agentId: string
  agentName: string
  /** The session in the dock, marked in the list. */
  sessionId: string | undefined
  disabled: boolean
  onPick(sessionId: string): void
}

/** The sessions, read each time the menu opens. */
function StudioChatHistoryItems({ agentId, sessionId, itemRef, onPick }: Pick<StudioChatHistoryProps, 'agentId' | 'sessionId' | 'onPick'> & { itemRef(index: number): (element: HTMLButtonElement | null) => void }) {
  const { user } = useStudioAuth()
  const owner = `operator:${user?.userId ?? ''}`
  const { answer, error } = useStudioCall(useCallback(() => studioApi.sessions(agentId, { owner, limit: STUDIO_CHAT_HISTORY_LIMIT }), [agentId, owner]))
  if (error !== null) return <div className="studio-dock-history-note">载入失败：{error}</div>
  if (answer === null) return <div className="studio-dock-history-note">载入中…</div>
  if (answer.sessions.length === 0) return <div className="studio-dock-history-note">还没有测试会话</div>
  const titleOf = (session: StudioSessionSummary): string => session.firstMessage ?? session.sessionId
  return answer.sessions.map((session, index) => (
    <button
      aria-current={session.sessionId === sessionId ? 'true' : undefined}
      className="popover-menu-item studio-dock-history-item"
      key={session.sessionId}
      onClick={() => onPick(session.sessionId)}
      ref={itemRef(index)}
      role="menuitem"
      tabIndex={-1}
      title={`${titleOf(session)}\n${String(session.turnCount)} 轮 · 会话 ${session.sessionId}`}
      type="button"
    >
      <span className="studio-dock-history-title">{titleOf(session)}</span>
      <span className="studio-dock-history-time">{formatStudioRelativeTime(session.updatedAt)}</span>
    </button>
  ))
}

/** The button and, while it is open, its menu. */
export function StudioChatHistory({ agentId, agentName, sessionId, disabled, onPick }: StudioChatHistoryProps) {
  const { open, toggle, close, rootRef, buttonRef, menuId, itemRef, onMenuKeyDown } = useStudioPopoverMenu()
  // The menu opens before its sessions are read, so the keys are heard on the button as well.
  useEffect(() => { if (disabled && open) close() }, [disabled, open, close])
  return (
    <div className="studio-dock-history" onKeyDown={open ? onMenuKeyDown : undefined} ref={rootRef}>
      <button
        aria-controls={open ? menuId : undefined}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`${agentName} 的历史会话`}
        className="dock-icon-button"
        data-tip={open ? undefined : '历史会话'}
        disabled={disabled}
        onClick={toggle}
        ref={buttonRef}
        type="button"
      >
        <HistoryIcon />
      </button>
      {open && (
        <div aria-label="历史会话" className="popover-menu studio-dock-history-menu" id={menuId} role="menu">
          <StudioChatHistoryItems
            agentId={agentId}
            itemRef={itemRef}
            onPick={(picked) => {
              close()
              onPick(picked)
            }}
            sessionId={sessionId}
          />
        </div>
      )}
    </div>
  )
}
