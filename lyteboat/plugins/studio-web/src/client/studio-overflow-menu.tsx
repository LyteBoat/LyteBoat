/**
 * The 「⋯」 menu at a row's end: what a row can do besides its main and second
 * action.
 * @module @lyteboat/studio-web/client/studio-overflow-menu
 */

import { useStudioPopoverMenu } from './studio-popover-menu.ts'

/** One action of the menu. */
interface StudioOverflowMenuItem {
  key: string
  label: string
  onSelect(): void
  disabled?: boolean
}

/** The button and, while it is open, its menu. */
export function StudioOverflowMenu({ items, label = '更多操作' }: { items: readonly StudioOverflowMenuItem[]; label?: string }) {
  const { open, toggle, close, rootRef, buttonRef, menuId, itemRef, onMenuKeyDown, onButtonKeyDown } = useStudioPopoverMenu()
  return (
    <div className="overflow-menu" ref={rootRef}>
      <button
        aria-controls={open ? menuId : undefined}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={label}
        className="overflow-menu-button"
        onClick={toggle}
        onKeyDown={onButtonKeyDown}
        ref={buttonRef}
        type="button"
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {open && (
        <div className="popover-menu overflow-menu-list" id={menuId} onKeyDown={onMenuKeyDown} role="menu">
          {items.map((item, index) => (
            <button
              className="popover-menu-item"
              disabled={item.disabled}
              key={item.key}
              onClick={() => {
                close()
                item.onSelect()
              }}
              ref={itemRef(index)}
              role="menuitem"
              tabIndex={-1}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
