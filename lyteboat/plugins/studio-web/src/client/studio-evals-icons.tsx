/**
 * The Evals pages' own icons, 12 px: the play mark of a
 * launch and the arrow of an export. The rest come from the Studio's icons.
 * @module @lyteboat/studio-web/client/studio-evals-icons
 */

export function StudioEvalsPlayIcon() {
  return (
    <svg aria-hidden="true" fill="currentColor" height="12" viewBox="0 0 24 24" width="12">
      <path d="M6 4v16l14-8z" />
    </svg>
  )
}

export function StudioEvalsExportIcon() {
  return (
    <svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="12">
      <path d="M12 4v12M6 10l6 6 6-6M4 20h16" />
    </svg>
  )
}
