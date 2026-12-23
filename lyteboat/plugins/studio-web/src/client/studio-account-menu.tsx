/**
 * The avatar at the top bar's right end and its menu: who is signed in, the
 * login name, the role, and the sign-out.
 * @module @lyteboat/studio-web/client/studio-account-menu
 */

import type { StudioPrincipal } from '@lyteboat/contracts/studio'
import { STUDIO_ROLE_LABELS } from './studio-auth-context.tsx'
import { LogoutIcon } from './studio-icons.tsx'
import { useStudioPopoverMenu } from './studio-popover-menu.ts'

/** The account of `user`. */
export function StudioAccountMenu({ user, onSignOut }: { user: StudioPrincipal; onSignOut(): void }) {
  const { open, toggle, close, rootRef, buttonRef, menuId, itemRef, onMenuKeyDown, onButtonKeyDown } = useStudioPopoverMenu()
  return (
    <div className="studio-account" ref={rootRef}>
      <button
        aria-controls={open ? menuId : undefined}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="账号"
        className="studio-topbar-tool"
        data-tip="账号"
        onClick={toggle}
        onKeyDown={onButtonKeyDown}
        ref={buttonRef}
        type="button"
      >
        <span aria-hidden="true" className="studio-account-avatar">{user.displayName.slice(0, 1)}</span>
      </button>
      {open && (
        <div className="popover-menu studio-account-menu" id={menuId} onKeyDown={onMenuKeyDown} role="menu">
          <div className="studio-account-menu-head">
            <strong>{user.displayName}</strong>
            <dl>
              <dt>登录名</dt>
              <dd className="mono">{user.userId}</dd>
              <dt>角色</dt>
              <dd>{STUDIO_ROLE_LABELS[user.role]}</dd>
            </dl>
          </div>
          <div className="popover-menu-separator" role="separator" />
          <button
            className="popover-menu-item"
            onClick={() => {
              close()
              onSignOut()
            }}
            ref={itemRef(0)}
            role="menuitem"
            tabIndex={-1}
            type="button"
          >
            <LogoutIcon />
            退出登录
          </button>
        </div>
      )}
    </div>
  )
}
