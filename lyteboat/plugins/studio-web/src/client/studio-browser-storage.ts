/**
 * What the pages keep in this browser (the theme, a collapsed list, the
 * dock's width, the agent last opened). Storage can be off (a private window
 * with storage blocked) or full; a choice then lasts only as long as the page.
 * @module @lyteboat/studio-web/client/studio-browser-storage
 */

/** What is kept under `key`; null when nothing is, or storage is off. */
export function readStudioStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    // Storage is off: the caller falls back to its default.
    return null
  }
}

/** Keep `value` under `key`. */
export function keepStudioStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage is off or full: the choice lives in the page's state only.
  }
}
