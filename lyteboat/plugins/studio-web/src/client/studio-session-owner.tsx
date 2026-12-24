/**
 * Whose session it is, where that is not an end user's: the Studio's own test
 * window, or lyteboat itself.
 * @module @lyteboat/studio-web/client/studio-session-owner
 */

import type { LyteboatRequestOwner } from '@lyteboat/contracts'

const STUDIO_SESSION_OWNER_KINDS: Record<Exclude<LyteboatRequestOwner['kind'], 'user'>, { label: string; title: string }> = {
  operator: { label: '测试', title: '在 Studio 的对话栏里发起，不计入概览' },
  system: { label: '系统', title: 'lyteboat 自己发起' },
}

/** The badge of an owner who is not an end user; nothing for one who is, or for no owner. */
export function StudioSessionOwnerBadge({ owner }: { owner: LyteboatRequestOwner | undefined }) {
  if (owner === undefined || owner.kind === 'user') return null
  const { label, title } = STUDIO_SESSION_OWNER_KINDS[owner.kind]
  return <span className="session-badge studio-session-badge" title={title}>{label}</span>
}
