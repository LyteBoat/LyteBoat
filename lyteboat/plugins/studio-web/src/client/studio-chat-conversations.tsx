/**
 * Where the dock's conversations live: above the shell, so moving between
 * agents and pages keeps them. The test window mounted for now holds its own,
 * so the provider only marks the place.
 * @module @lyteboat/studio-web/client/studio-chat-conversations
 */

import type { ReactNode } from 'react'

/** Mounted by the shell per user (`key`), so one user's conversations never reach another. */
export function StudioChatConversationsProvider({ children }: { children: ReactNode }) {
  return children
}
