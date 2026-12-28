/**
 * The pages' entry: the fonts and stylesheets, then the router under
 * `/studio`, the auth state, and the dialogs around the route table, rendered
 * into `#root`. The five files under `nano/` imported here are the interface's design system,
 * kept byte for byte (tests/studio-styles.spec.ts); their order here is the
 * cascade's. A stylesheet of lyteboat's own (`studio-lyteboat-*.css`) is
 * imported by the module that uses its classes; the 飞轮 page's two, whose
 * classes many modules share, are imported here after the design system.
 * @module @lyteboat/studio-web/client/studio-main
 */

import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './nano/index.css'
import './nano/overview.css'
import './nano/agentOverview.css'
import './nano/evals.css'
import './nano/flywheel.css'
import './studio-lyteboat-flywheel.css'
import './studio-lyteboat-flywheel-cases.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { StudioApp } from './studio-app.tsx'
import { StudioAuthProvider } from './studio-auth-context.tsx'
import { StudioConfirmProvider } from './studio-confirm-dialog.tsx'

const root = document.getElementById('root')
if (root === null) throw new Error('studio-web: the page has no #root element')

createRoot(root).render(
  <StrictMode>
    <BrowserRouter basename="/studio">
      <StudioAuthProvider>
        <StudioConfirmProvider>
          <StudioApp />
        </StudioConfirmProvider>
      </StudioAuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
