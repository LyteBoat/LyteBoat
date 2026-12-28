/**
 * 山海图, the ontology's page at `/ontology`: a tree on the left, the graph in
 * the middle, the selected definition's details on the right, with a run tab
 * that counts executions and queries on the same graph and a tab of the
 * checks' findings. Read-only.
 * @module @lyteboat/studio-web/client/studio-ontology-page
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import type { StudioOntologyPageAnswer } from '@lyteboat/contracts/studio'
import { studioApi } from './studio-api-client.ts'
import { StudioOntologyDetailPanel } from './studio-ontology-detail-panel.tsx'
import { StudioOntologyGraphCanvas } from './studio-ontology-graph-canvas.tsx'
import { buildStudioOntologyIndex, studioOntologyDomainScope, studioOntologyEgoScope, type StudioOntologyGraphLine } from './studio-ontology-graph-scope.ts'
import { StudioOntologyIssuesPane } from './studio-ontology-issues-pane.tsx'
import {
  STUDIO_ONTOLOGY_ISSUES_PATH, STUDIO_ONTOLOGY_PAGE_PATH, STUDIO_ONTOLOGY_RUNS_PATH, studioOntologyDomainPath, studioOntologyNodePath,
} from './studio-ontology-page-path.ts'
import { StudioOntologyActionRunPanel, StudioOntologyDomainRunSummary, StudioOntologyLineRunPanel, StudioOntologyRunToolbar } from './studio-ontology-run-panels.tsx'
import { studioOntologyRunLines, type StudioOntologyRunLines, type StudioOntologyRunPeriod } from './studio-ontology-run-traffic.ts'
import { StudioOntologyTree } from './studio-ontology-tree.tsx'
import { useStudioOntologyRuns } from './studio-ontology-run-loading.ts'
import './nano/ontology.css'
import './studio-lyteboat-ontology.css'

const NO_RUN_LINES: StudioOntologyRunLines = new Map()

type StudioOntologyPageLoad = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; view: StudioOntologyPageAnswer }

function useStudioOntologyPageLoad(): { load: StudioOntologyPageLoad; retry: () => void } {
  const [load, setLoad] = useState<StudioOntologyPageLoad>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    studioApi.ontologyPage().then(
      (view) => { if (current) setLoad({ state: 'ready', view }) },
      () => { if (current) setLoad({ state: 'failed' }) },
    )
    return () => { current = false }
  }, [attempt])
  return { load, retry: () => { setLoad({ state: 'loading' }); setAttempt(count => count + 1) } }
}

/** The page at `/ontology`, `/ontology/runs`, and `/ontology/checks`. */
export function StudioOntologyPage() {
  const { load, retry } = useStudioOntologyPageLoad()
  const { pathname, search } = useLocation()
  if (load.state === 'ready' && !load.view.version) {
    return <div className="ontology-page studio-ontology-page"><div className="ontology-notice">这个项目还没有本体</div></div>
  }
  const onIssues = pathname === STUDIO_ONTOLOGY_ISSUES_PATH
  const onRuns = pathname === STUDIO_ONTOLOGY_RUNS_PATH
  const issueCount = load.state === 'ready' ? load.view.issues.length : 0
  return (
    <div className="ontology-page studio-ontology-page">
      <h1 className="sr-only">山海图</h1>
      <div className="ontology-head">
        <nav aria-label="山海图" className="ontology-tabs">
          <StudioOntologyTab active={!onIssues && !onRuns} to={STUDIO_ONTOLOGY_PAGE_PATH + search}>定义</StudioOntologyTab>
          <StudioOntologyTab active={onRuns} to={STUDIO_ONTOLOGY_RUNS_PATH + search}>运行</StudioOntologyTab>
          <StudioOntologyTab active={onIssues} to={STUDIO_ONTOLOGY_ISSUES_PATH + search}>
            校验{issueCount > 0 && <span className="ontology-count">{issueCount}</span>}
          </StudioOntologyTab>
        </nav>
        {load.state === 'ready' && <span className="ontology-version">版本 <span className="ontology-mono">{load.view.version}</span></span>}
      </div>
      {load.state === 'loading' && <div aria-label="载入中" className="ontology-loading-line" role="status" />}
      {load.state === 'failed' && (
        <div className="ontology-notice" role="alert">
          本体图没载入
          <button className="btn" onClick={retry} type="button">重试</button>
        </div>
      )}
      {load.state === 'ready' && <StudioOntologyPageBody onIssues={onIssues} onRuns={onRuns} view={load.view} />}
    </div>
  )
}

function StudioOntologyTab({ active, to, children }: { active: boolean; to: string; children: ReactNode }) {
  return <Link aria-current={active ? 'page' : undefined} className={`ontology-tab ${active ? 'active' : ''}`} to={to}>{children}</Link>
}

function StudioOntologyPageBody({ view, onIssues, onRuns }: { view: StudioOntologyPageAnswer; onIssues: boolean; onRuns: boolean }) {
  const navigate = useNavigate()
  const [search] = useSearchParams()
  const [expandedFor, setExpandedFor] = useState<string | null>(null)
  const [period, setPeriod] = useState<StudioOntologyRunPeriod>('today')
  const [picked, setPicked] = useState<{ scene: string; line: StudioOntologyGraphLine } | null>(null)
  const index = useMemo(() => buildStudioOntologyIndex(view), [view])

  const nodeId = search.get('node')
  const selected = nodeId ? index.nodes.get(nodeId) ?? null : null
  const domain = selected?.domain
    ?? view.domains.find(entry => entry.name === search.get('domain'))?.name
    ?? view.domains[0]?.name ?? ''
  const selectedId = selected?.id ?? null

  const near = useMemo(
    () => selectedId ? studioOntologyEgoScope(index, selectedId, false) : studioOntologyDomainScope(index, domain), [index, selectedId, domain])
  const whole = useMemo(() => selectedId ? studioOntologyEgoScope(index, selectedId, true) : null, [index, selectedId])
  const canExpand = whole !== null && whole.depths.size > near.depths.size
  const expanded = canExpand && expandedFor === selectedId

  const tab = onRuns ? STUDIO_ONTOLOGY_RUNS_PATH : STUDIO_ONTOLOGY_PAGE_PATH
  const selectNode = useCallback((id: string) => {
    setPicked(null)
    void navigate(studioOntologyNodePath(tab, id))
  }, [navigate, tab])
  const selectDomain = useCallback((name: string) => {
    setPicked(null)
    void navigate(studioOntologyDomainPath(tab, name))
  }, [navigate, tab])

  const runs = useStudioOntologyRuns(onRuns, domain, period)
  const runsView = runs.loaded?.view
  const runLines = useMemo(() => runsView ? studioOntologyRunLines(runsView) : NO_RUN_LINES, [runsView])
  // An open line belongs to the graph it was opened on: back and forward change the graph and must close it without waiting for that graph to return.
  const scene = `${tab}|${selectedId ?? domain}|${expanded}`
  if (picked && picked.scene !== scene) setPicked(null)

  function detailPanel(): ReactNode {
    if (!onRuns) return selected && <StudioOntologyDetailPanel index={index} node={selected} onSelect={selectNode} />
    if (runs.failed) {
      return (
        <aside aria-label="运行数据" className="ontology-detail" role="alert">
          <div className="ontology-run-failed">运行数据没载入<button className="btn" onClick={runs.retry} type="button">重试</button></div>
        </aside>
      )
    }
    if (runs.loaded && picked) {
      return <StudioOntologyLineRunPanel index={index} line={picked.line} loaded={runs.loaded} onSelect={selectNode} period={period} runs={runLines} />
    }
    if (selected && selected.kind !== 'action') return <StudioOntologyDetailPanel index={index} node={selected} onSelect={selectNode} />
    if (!runs.loaded || !selected) return null
    return <StudioOntologyActionRunPanel index={index} loaded={runs.loaded} node={selected} onSelect={selectNode} period={period} />
  }

  if (onIssues) return <StudioOntologyIssuesPane index={index} issues={view.issues} />
  // The definition in the URL is gone: back to the domain's whole graph, leaving no URL that matches nothing.
  if (nodeId && !selected) return <Navigate replace to={tab} />
  if (onRuns && runsView && !runsView.recording) return <div className="ontology-notice">没配数据库，运行没有在记</div>
  return (
    <div className="ontology-columns">
      {onRuns && runs.loading && <div aria-label="载入中" className="ontology-loading-line" role="status" />}
      <StudioOntologyTree
        domain={domain} domains={view.domains} nodes={view.nodes} onSelectDomain={selectDomain} onSelectNode={selectNode} selected={selected}
      />
      <StudioOntologyGraphCanvas
        domain={domain}
        expanded={canExpand ? expanded : null}
        index={index}
        onSelect={selectNode}
        onToggleExpanded={() => setExpandedFor(expanded ? null : selectedId)}
        scope={expanded && whole ? whole : near}
        selectedId={selectedId}
        traffic={onRuns ? {
          runs: runLines,
          pickedLineId: picked?.line.id ?? null,
          onPickLine: line => setPicked(line && { scene, line }),
          toolbar: <StudioOntologyRunToolbar onPeriod={setPeriod} period={period} />,
          summary: runsView && !selected && !picked ? <StudioOntologyDomainRunSummary view={runsView} /> : null,
        } : null}
      />
      {detailPanel()}
    </div>
  )
}
