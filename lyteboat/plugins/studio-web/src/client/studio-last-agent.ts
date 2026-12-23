/**
 * The agent a user last opened, so `/agents` can reopen it; kept per user, as
 * the dock's width is.
 * @module @lyteboat/studio-web/client/studio-last-agent
 */

import { keepStudioStorage, readStudioStorage } from './studio-browser-storage.ts'

function studioLastAgentKey(userId: string): string {
  return `lyteboat-studio:last-agent:${userId}`
}

/** The agent `userId` last opened in this browser, or null. */
export function readStudioLastAgentId(userId: string): string | null {
  return readStudioStorage(studioLastAgentKey(userId))
}

/** Remember the agent `userId` has open. */
export function keepStudioLastAgentId(userId: string, agentId: string): void {
  keepStudioStorage(studioLastAgentKey(userId), agentId)
}
