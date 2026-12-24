/**
 * The Sessions list grouped by whose sessions they are.
 * @module @lyteboat/studio-web/client/studio-session-groups
 */

import type { LyteboatRequestOwner } from '@lyteboat/contracts'
import type { StudioSessionSummary } from '@lyteboat/contracts/studio'
import { studioSessionOwnerLabel } from './studio-session-format.ts'

/** One owner's sessions; `key` tells a user from an operator of the same id. */
interface StudioSessionGroup {
  key: string
  owner: LyteboatRequestOwner | undefined
  sessions: StudioSessionSummary[]
}

/** The sessions under their owners, the owners in the order they first appear. */
export function studioSessionGroupsOf(sessions: readonly StudioSessionSummary[]): StudioSessionGroup[] {
  const groups = new Map<string, StudioSessionGroup>()
  for (const session of sessions) {
    const key = studioSessionOwnerLabel(session.owner)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, { key, owner: session.owner, sessions: [session] })
    else group.sessions.push(session)
  }
  return [...groups.values()]
}
