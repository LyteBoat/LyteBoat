/**
 * An agent's evals at `/evals/:agentId/datasets` and `/evals/:agentId/runs`:
 * the tab bar (the URL is the tab), its actions (refresh; a new run for
 * editors and admins on the runs), and the tab's list. A reading that failed
 * after the list was there says so above it.
 * @module @lyteboat/studio-web/client/studio-evals-home
 */

import { useState } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import type { StudioEvalRun } from '@lyteboat/contracts/studio'
import { canRunStudioEvals, useStudioAuth } from './studio-auth-context.tsx'
import { useStudioEvalsAgent } from './studio-evals-agent-scope.tsx'
import { StudioEvalsDatasetList } from './studio-evals-dataset-list.tsx'
import { StudioEvalsNewRunDialog } from './studio-evals-new-run-dialog.tsx'
import { StudioEvalsEmpty, StudioEvalsErrorCallout, StudioEvalsLoadFailed } from './studio-evals-primitives.tsx'
import { StudioEvalsRunList } from './studio-evals-run-list.tsx'
import { PlusIcon, RefreshIcon } from './studio-icons.tsx'

type StudioEvalsHomeTab = 'cases' | 'runs'

const STUDIO_EVALS_TAB_PATHS: Readonly<Record<StudioEvalsHomeTab, string>> = { cases: 'datasets', runs: 'runs' }

function StudioEvalsTabBar({ tab, onNewRun }: { tab: StudioEvalsHomeTab; onNewRun(): void }) {
  const { agentId, caseFiles, casesError, runs, reloadCases, reloadRuns } = useStudioEvalsAgent()
  const { user } = useStudioAuth()
  const [refreshing, setRefreshing] = useState(false)
  const hasCases = caseFiles?.some(file => file.cases.length > 0) ?? false
  const newRunHint = hasCases ? '新建一次评测运行' : caseFiles !== null ? '先写一个用例文件' : casesError === null ? '正在读取用例文件' : `用例文件读不到：${casesError}`
  const tabs: readonly { id: StudioEvalsHomeTab; label: string; count: number | undefined }[] = [
    { id: 'cases', label: '数据集', count: caseFiles?.length },
    { id: 'runs', label: '运行记录', count: runs?.length },
  ]
  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    await Promise.all([reloadCases(), reloadRuns()])
    setRefreshing(false)
  }
  return (
    <div className="evals-subtab-bar">
      <h1 className="sr-only">评测</h1>
      <nav aria-label="评测分区">
        {tabs.map(({ id, label, count }) => (
          <NavLink aria-label={label} className={`evals-subtab-pill ${tab === id ? 'active' : ''}`} key={id} to={`/evals/${agentId}/${STUDIO_EVALS_TAB_PATHS[id]}`}>
            <span>{label}</span>
            {count !== undefined && <span className="evals-subtab-pill-count">{count}</span>}
          </NavLink>
        ))}
      </nav>
      <div className="evals-subtab-spacer" />
      <div className="evals-subtab-actions">
        <button aria-label="刷新" className="btn btn-sm" disabled={refreshing} onClick={() => void refresh()} title="刷新" type="button"><RefreshIcon /></button>
        {canRunStudioEvals(user?.role) && tab === 'runs' && (
          <button className="btn btn-sm btn-accent" disabled={!hasCases} onClick={onNewRun} title={newRunHint} type="button"><PlusIcon /> 新建运行</button>
        )}
      </div>
    </div>
  )
}

function StudioEvalsTabList({ tab }: { tab: StudioEvalsHomeTab }) {
  const { agentId, caseFiles, casesError, runs, runsError, reloadCases, reloadRuns } = useStudioEvalsAgent()
  const [answer, error, reload] = tab === 'cases' ? [caseFiles, casesError, reloadCases] : [runs, runsError, reloadRuns]
  if (answer === null) {
    return (
      <div className="evals-list-page">
        {error === null ? <StudioEvalsEmpty title="载入中…" /> : <StudioEvalsLoadFailed error={error} onRetry={() => void reload()} />}
      </div>
    )
  }
  return (
    <>
      {error !== null && <StudioEvalsErrorCallout label="刷新失败" message={error} />}
      {tab === 'cases'
        ? <StudioEvalsDatasetList agentId={agentId} caseFiles={caseFiles ?? []} runs={runs} />
        : <StudioEvalsRunList agentId={agentId} caseFiles={caseFiles ?? []} onChange={reloadRuns} runs={runs ?? []} />}
    </>
  )
}

/** The home of one agent's evals, on the tab its route names; `cases` is the datasets' tab. */
export function StudioEvalsHome({ tab }: { tab: StudioEvalsHomeTab }) {
  const { agentId, runs, reloadRuns } = useStudioEvalsAgent()
  const navigate = useNavigate()
  const [newRunOpen, setNewRunOpen] = useState(false)
  const started = (run: StudioEvalRun): void => {
    setNewRunOpen(false)
    void navigate(`/evals/${agentId}/runs/${encodeURIComponent(run.runId)}`)
    void reloadRuns()
  }
  return (
    <div className="evals-page" data-evals-tab={STUDIO_EVALS_TAB_PATHS[tab]}>
      <StudioEvalsTabBar onNewRun={() => setNewRunOpen(true)} tab={tab} />
      <StudioEvalsTabList key={tab} tab={tab} />
      {newRunOpen && <StudioEvalsNewRunDialog agentId={agentId} onClose={() => setNewRunOpen(false)} onStarted={started} runs={runs ?? []} />}
    </div>
  )
}
