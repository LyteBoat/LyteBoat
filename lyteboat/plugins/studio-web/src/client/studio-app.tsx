/**
 * The pages' routes under `/studio`: `/login` for everyone; the rest behind a
 * sign-in, inside the shell: the overview (`/users` and `/system` open the
 * system drawer over it), the ontology, an agent's workspace (`/agents` opens
 * the last agent, `/agents/:agentId` its overview), an agent's evals
 * (`/evals` opens the first agent's datasets, `/evals/:agentId` that agent's),
 * and, while the Studio shows the flywheel, an agent's 飞轮 (`/rsi` opens the
 * last agent's, `/rsi/:agentId` its first tab) and 业务洞察 (`/business`,
 * likewise).
 * @module @lyteboat/studio-web/client/studio-app
 */

import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { StudioAgentPage } from './studio-agent-page.tsx'
import { StudioAgentsLanding } from './studio-agents-landing.tsx'
import { useStudioAuth } from './studio-auth-context.tsx'
import { StudioEvalsAgentScope } from './studio-evals-agent-scope.tsx'
import { StudioEvalsComparePage } from './studio-evals-compare-page.tsx'
import { StudioEvalsDatasetWorkbench } from './studio-evals-dataset-workbench.tsx'
import { StudioEvalsHome } from './studio-evals-home.tsx'
import { StudioEvalsRunDetail } from './studio-evals-run-detail.tsx'
import { StudioFlywheelLanding, StudioFlywheelPage } from './studio-flywheel-page.tsx'
import { STUDIO_FLYWHEEL_PATH } from './studio-flywheel-workspace.ts'
import { StudioInsightLanding, StudioInsightPage } from './studio-insight-page.tsx'
import { STUDIO_INSIGHT_PATH } from './studio-insight-workspace.ts'
import { StudioLoginPage } from './studio-login-page.tsx'
import { StudioOntologyPage } from './studio-ontology-page.tsx'
import { StudioOverviewPage } from './studio-overview-page.tsx'
import { StudioShell, useStudioShell } from './studio-shell.tsx'
import { StudioTimeZoneGate } from './studio-time-zone-gate.tsx'

function StudioSignedInRoute() {
  const { user, initializing } = useStudioAuth()
  const location = useLocation()
  if (initializing) return null
  if (user === null) return <Navigate replace to={`/login?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`} />
  return <Outlet />
}

function StudioEvalsWorkspace() {
  return <div className="evals-workspace"><Outlet /></div>
}

function StudioEvalsFirstAgent() {
  const { agents, agentsLoading, agentsError } = useStudioShell()
  const first = agents[0]
  if (first !== undefined) return <Navigate replace to={`/evals/${first.id}/datasets`} />
  if (agentsLoading) return <div className="evals-empty"><strong>载入中…</strong></div>
  if (agentsError !== null) return <div className="evals-empty"><strong>载入失败</strong><span>{agentsError}</span></div>
  return <div className="evals-empty"><strong>暂无智能体</strong></div>
}

/** The flywheel's pages: nothing until the shell has read whether the Studio shows the flywheel, and the overview when it does not or that could not be read. */
function StudioFlywheelRoute() {
  const { flywheelShown } = useStudioShell()
  if (flywheelShown === null) return null
  if (!flywheelShown) return <Navigate replace to="/" />
  return <Outlet />
}

const overviewElement = <StudioTimeZoneGate><StudioOverviewPage /></StudioTimeZoneGate>

/** The route table. */
export function StudioApp() {
  return (
    <Routes>
      <Route element={<StudioLoginPage />} path="/login" />
      <Route element={<StudioSignedInRoute />}>
        <Route element={<StudioShell />} path="/">
          <Route element={overviewElement} index />
          <Route element={overviewElement} path="users" />
          <Route element={overviewElement} path="system" />
          <Route element={<StudioOntologyPage />} path="ontology/*" />
          <Route element={<StudioAgentsLanding />} path="agents" />
          <Route element={<Navigate replace to="overview" />} path="agents/:agentId" />
          <Route element={<StudioAgentPage />} path="agents/:agentId/:section" />
          <Route element={<StudioEvalsWorkspace />} path="evals">
            <Route element={<StudioEvalsFirstAgent />} index />
            <Route element={<StudioEvalsAgentScope />} path=":agentId">
              <Route element={<Navigate replace to="datasets" />} index />
              <Route element={<Navigate replace to="../datasets" />} path="cases" />
              <Route element={<StudioEvalsHome tab="cases" />} path="datasets" />
              <Route element={<StudioEvalsDatasetWorkbench />} path="datasets/:datasetId" />
              <Route element={<StudioEvalsHome tab="runs" />} path="runs" />
              <Route element={<StudioEvalsRunDetail />} path="runs/:runId" />
              <Route element={<StudioEvalsComparePage />} path="compare" />
            </Route>
          </Route>
          <Route element={<StudioFlywheelRoute />} path={STUDIO_FLYWHEEL_PATH.slice(1)}>
            <Route element={<StudioFlywheelLanding />} index />
            <Route element={<StudioFlywheelPage />} path=":agentId" />
            <Route element={<StudioFlywheelPage />} path=":agentId/:tab" />
          </Route>
          <Route element={<StudioFlywheelRoute />} path={STUDIO_INSIGHT_PATH.slice(1)}>
            <Route element={<StudioInsightLanding />} index />
            <Route element={<StudioInsightPage />} path=":agentId" />
            <Route element={<StudioInsightPage />} path=":agentId/:tab" />
          </Route>
        </Route>
      </Route>
      <Route element={<Navigate replace to="/" />} path="*" />
    </Routes>
  )
}
