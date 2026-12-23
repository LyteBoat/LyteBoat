/**
 * The dock at the shell's right edge: a conversation with the selected agent.
 * It stays mounted while collapsed, so an answer keeps arriving; its left edge
 * drags its width.
 * @module @lyteboat/studio-web/client/studio-chat-dock
 */

import type { StudioAgent } from '@lyteboat/contracts/studio'
import { StudioChatPanel } from './studio-chat-panel.tsx'
import { useStudioDockResize } from './studio-dock-width.ts'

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

/** The dock, on the pages under `/agents`, for whoever may talk to an agent. */
export function StudioChatDock({ agent, visible, width, minWidth, maxWidth, onWidthChange, onClose }: StudioChatDockProps) {
  const { resizing, startResize } = useStudioDockResize({ width, minWidth, maxWidth, onWidthChange })
  return (
    <aside aria-label={`${agent === null ? '对话' : agent.name ?? agent.id} 对话栏`} className={`decision-dock ${visible ? '' : 'decision-dock-hidden'} ${resizing ? 'decision-dock-resizing' : ''}`}>
      <button aria-label="调整对话栏宽度" className="decision-dock-resize-handle" onPointerDown={startResize} type="button" />
      {agent !== null && <StudioChatPanel agent={agent} key={agent.id} onClose={onClose} onResizeStart={startResize} />}
    </aside>
  )
}
