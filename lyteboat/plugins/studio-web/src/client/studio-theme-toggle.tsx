/**
 * The dark / light switch. Dark is the default whatever the system prefers; a
 * choice is kept only once someone makes one, and `public/studio-theme.js`
 * reads it back before the first paint.
 * @module @lyteboat/studio-web/client/studio-theme-toggle
 */

import { useState } from 'react'
import { keepStudioStorage } from './studio-browser-storage.ts'
import { MoonIcon, SunIcon } from './studio-icons.tsx'

type StudioTheme = 'light' | 'dark'

const STUDIO_THEME_KEY = 'lyteboat-studio-theme-choice'

/** The toggle button; `className` draws it for the top bar or, by default, on its own. */
export function StudioThemeToggle({ className = 'theme-toggle-button' }: { className?: string }) {
  const [theme, setTheme] = useState<StudioTheme>(() => (document.documentElement.dataset['theme'] === 'light' ? 'light' : 'dark'))
  const next: StudioTheme = theme === 'light' ? 'dark' : 'light'
  const label = next === 'dark' ? '切换到深色' : '切换到浅色'

  function switchTheme(): void {
    document.documentElement.dataset['theme'] = next
    keepStudioStorage(STUDIO_THEME_KEY, next)
    setTheme(next)
  }

  return (
    <button aria-label={label} className={className} data-tip={label} onClick={switchTheme} type="button">
      {theme === 'light' ? <MoonIcon /> : <SunIcon />}
    </button>
  )
}
