/**
 * The pages' dialogs, in place of `window.confirm` and `window.alert`: mount
 * {@link StudioConfirmProvider} once, await `useStudioConfirm()(…)`, which
 * resolves true when confirmed, or `useStudioAlert()(…)`, which resolves when
 * read. Escape and the scrim cancel; the confirming button has focus.
 * @module @lyteboat/studio-web/client/studio-confirm-dialog
 */

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { StudioModal } from './studio-modal.tsx'

/** What an alert says. */
interface StudioAlertOptions {
  title: string
  message?: string
  tone?: 'default' | 'danger'
  confirmLabel?: string
}

/** What a confirmation asks. */
interface StudioConfirmOptions extends StudioAlertOptions {
  cancelLabel?: string
}

type StudioDialog = { kind: 'confirm'; options: StudioConfirmOptions } | { kind: 'alert'; options: StudioAlertOptions }

type StudioDialogRequest = (dialog: StudioDialog) => Promise<boolean>

const StudioDialogContext = createContext<StudioDialogRequest | null>(null)

function StudioDialogView({ dialog, settle }: { dialog: StudioDialog; settle(confirmed: boolean): void }) {
  const { title, message, tone = 'default', confirmLabel } = dialog.options
  const danger = tone === 'danger'
  const cancel = (): void => settle(false)
  return (
    <StudioModal
      alert={danger}
      footer={(
        <>
          {dialog.kind === 'confirm' && <button className="btn" onClick={cancel} type="button">{dialog.options.cancelLabel ?? '取消'}</button>}
          <button className={`btn ${danger ? 'btn-danger' : 'btn-accent'}`} onClick={() => settle(true)} type="button">
            {confirmLabel ?? (dialog.kind === 'alert' ? '知道了' : '确定')}
          </button>
        </>
      )}
      onClose={cancel}
      title={title}
    >
      {message !== undefined && message !== '' && <p className="studio-modal-message">{message}</p>}
    </StudioModal>
  )
}

/** Provide the dialogs to the pages. */
export function StudioConfirmProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<{ dialog: StudioDialog; resolve: (confirmed: boolean) => void } | null>(null)
  const request = useCallback<StudioDialogRequest>(dialog => new Promise(resolve => { setActive({ dialog, resolve }) }), [])
  const settle = useCallback((confirmed: boolean) => {
    setActive((current) => {
      current?.resolve(confirmed)
      return null
    })
  }, [])
  return (
    <StudioDialogContext.Provider value={request}>
      {children}
      {/* On <body>: an open drawer makes #root inert, and a confirmation asked from inside the drawer must stay clickable. */}
      {active !== null && createPortal(<StudioDialogView dialog={active.dialog} settle={settle} />, document.body)}
    </StudioDialogContext.Provider>
  )
}

function useStudioDialogRequest(): StudioDialogRequest {
  const request = useContext(StudioDialogContext)
  if (request === null) throw new Error('the Studio dialogs must be used inside StudioConfirmProvider')
  return request
}

/** Ask for a confirmation; only inside {@link StudioConfirmProvider}. */
export function useStudioConfirm(): (options: StudioConfirmOptions) => Promise<boolean> {
  const request = useStudioDialogRequest()
  return useCallback(options => request({ kind: 'confirm', options }), [request])
}

/** Say something that has to be read; only inside {@link StudioConfirmProvider}. */
export function useStudioAlert(): (options: StudioAlertOptions) => Promise<void> {
  const request = useStudioDialogRequest()
  return useCallback(async (options) => { await request({ kind: 'alert', options }) }, [request])
}
