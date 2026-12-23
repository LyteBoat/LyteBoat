/**
 * One of an agent's case files at `/evals/:agentId/datasets/:datasetId`, read
 * only: its cases on the left (filterable, collapsible), and the chosen case's
 * turns on the right, each with the message, the context it brings, and its
 * checks. A file that does not load says why in place of its cases. Editors
 * and admins try a case: a real run of that case alone, opened as soon as it
 * starts.
 * @module @lyteboat/studio-web/client/studio-evals-dataset-workbench
 */

import { useMemo, useState, type KeyboardEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import type { StudioEvalCase, StudioEvalCaseFile } from '@lyteboat/contracts/studio'
import { studioApi, studioErrorMessage } from './studio-api-client.ts'
import { canRunStudioEvals, useStudioAuth } from './studio-auth-context.tsx'
import { StudioCollapsedRail, StudioRailToggle, useStudioRailCollapse } from './studio-collapsible-rail.tsx'
import { useStudioAlert } from './studio-confirm-dialog.tsx'
import { useStudioEvalsAgent } from './studio-evals-agent-scope.tsx'
import { studioEvalExpectRows } from './studio-evals-check-copy.ts'
import { StudioEvalsExpectTable } from './studio-evals-expect-table.tsx'
import { StudioEvalsPlayIcon } from './studio-evals-icons.tsx'
import { StudioEvalsCrumbs, StudioEvalsEmpty, StudioEvalsLoadFailed } from './studio-evals-primitives.tsx'
import { StudioEvalsContextTags, StudioEvalsTurnGutter, StudioEvalsTurnUserEcho } from './studio-evals-turn-atoms.tsx'
import { SearchIcon } from './studio-icons.tsx'
import { studioTextMatches } from './studio-text-filter.ts'

function StudioEvalsCaseRow({ evalCase, active, onSelect }: { evalCase: StudioEvalCase; active: boolean; onSelect(): void }) {
  const message = evalCase.turns[0]?.message ?? ''
  const checks = evalCase.turns.reduce((count, turn) => count + studioEvalExpectRows(turn.expect).length, 0)
  const selectByKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onSelect()
  }
  return (
    <div aria-current={active} className={`evals-case-row ${active ? 'active' : ''}`} onClick={onSelect} onKeyDown={selectByKey} role="button" tabIndex={0}>
      <span className="evals-case-row-msg">{message === '' ? <span className="evals-muted">（无用户消息）</span> : message}</span>
      <span className="evals-case-row-meta">
        <span>
          {evalCase.turns.length > 1 && (
            <span className="evals-turn-badge" title={`多轮用例 · ${String(evalCase.turns.length)} 轮`}>
              {evalCase.turns.length}<span aria-hidden="true" className="evals-turn-stack" />
            </span>
          )}
        </span>
        <span />
        {checks === 0 ? <span className="evals-pill evals-pill-warn" style={{ fontSize: 'var(--fs-xs)' }}>未设检查</span> : <span>{checks} 项检查</span>}
      </span>
    </div>
  )
}

function StudioEvalsCaseList({ file, selectedId, onSelect, onCollapse }: { file: StudioEvalCaseFile; selectedId: string | undefined; onSelect(caseId: string): void; onCollapse(): void }) {
  const [filter, setFilter] = useState('')
  const visible = useMemo(() => file.cases.filter(evalCase => studioTextMatches(filter, [evalCase.id, ...evalCase.turns.map(turn => turn.message)])), [file, filter])
  return (
    <section aria-label="用例" className="evals-surface evals-case-list">
      <header className="evals-surface-head" style={{ gap: 10 }}>
        <span className="evals-surface-head-title" style={{ flex: 1 }}>用例</span>
        <span className="evals-surface-head-meta">{file.cases.length}</span>
        <StudioRailToggle label="收起用例" onToggle={onCollapse} />
      </header>
      <div className="evals-case-filter-row">
        <label className="evals-input evals-search-input">
          <SearchIcon />
          <input aria-label="筛选用例" onChange={event => setFilter(event.target.value)} placeholder="筛选用例" value={filter} />
        </label>
      </div>
      <div className="evals-case-list-body">
        {file.error !== undefined && <StudioEvalsEmpty detail={file.error} title="载入失败" />}
        {file.error === undefined && visible.length === 0 && <StudioEvalsEmpty title={file.cases.length === 0 ? '暂无用例' : '没有匹配的用例'} />}
        {visible.map(evalCase => <StudioEvalsCaseRow active={evalCase.id === selectedId} evalCase={evalCase} key={evalCase.id} onSelect={() => onSelect(evalCase.id)} />)}
      </div>
    </section>
  )
}

function StudioEvalsCaseTurnCard({ turn, index }: { turn: StudioEvalCase['turns'][number]; index: number }) {
  const rows = studioEvalExpectRows(turn.expect)
  return (
    <div className="evals-turn-card evals-turn-card-idle" data-turn={index + 1}>
      <StudioEvalsTurnGutter state="idle" turn={index + 1} />
      <div className="evals-turn-body">
        <div className="evals-turn-section">
          <div className="evals-turn-section-head"><span className="evals-kicker">用户</span></div>
          <StudioEvalsTurnUserEcho text={turn.message} />
        </div>
        {turn.context !== undefined && (
          <div className="evals-turn-section">
            <div className="evals-turn-section-head"><span className="evals-kicker">这一轮的上下文</span></div>
            <span className="evals-tags-strip"><StudioEvalsContextTags context={turn.context} /></span>
          </div>
        )}
        <div className="evals-turn-section evals-checks-block">
          <div className="evals-checks-block-head"><span className="evals-kicker">检查 · {rows.length}</span></div>
          {rows.length > 0 && <StudioEvalsExpectTable rows={rows} />}
        </div>
      </div>
    </div>
  )
}

function StudioEvalsCaseTryButton({ caseId }: { caseId: string }) {
  const { agentId, reloadRuns } = useStudioEvalsAgent()
  const navigate = useNavigate()
  const alert = useStudioAlert()
  const [starting, setStarting] = useState(false)
  const start = async (): Promise<void> => {
    setStarting(true)
    try {
      const run = await studioApi.startEvalRun({ agentId, mode: 'real', caseIds: [caseId] })
      void navigate(`/evals/${agentId}/runs/${encodeURIComponent(run.runId)}`)
      void reloadRuns()
    } catch (error: unknown) {
      setStarting(false)
      await alert({ title: '试跑失败', message: studioErrorMessage(error), tone: 'danger' })
    }
  }
  return (
    <button className="btn btn-sm evals-try-btn" disabled={starting} onClick={() => void start()} title="只跑这一条用例：调用模型，结果存成一条运行记录" type="button">
      <StudioEvalsPlayIcon /> {starting ? '启动中…' : '试跑'}
    </button>
  )
}

function StudioEvalsCaseView({ evalCase, canRun }: { evalCase: StudioEvalCase; canRun: boolean }) {
  return (
    <>
      <header className="evals-surface-head">
        <div style={{ alignItems: 'center', display: 'flex', gap: 12, minWidth: 0 }}>
          <span className="evals-surface-head-title evals-mono-sm" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{evalCase.id}</span>
          <span className="evals-turn-badge" style={{ flexShrink: 0 }}>{evalCase.turns.length}<span aria-hidden="true" className="evals-turn-stack" /> 轮</span>
        </div>
        {canRun && <div style={{ alignItems: 'center', display: 'flex', gap: 6 }}><StudioEvalsCaseTryButton caseId={evalCase.id} /></div>}
      </header>
      <div className="evals-case-editor-body">
        {evalCase.context !== undefined && (
          <section className="evals-case-meta">
            <span className="evals-tags-strip"><span className="evals-kicker">上下文</span><StudioEvalsContextTags context={evalCase.context} /></span>
          </section>
        )}
        {evalCase.turns.map((turn, index) => <StudioEvalsCaseTurnCard index={index} key={`${String(index)}-${turn.message}`} turn={turn} />)}
      </div>
    </>
  )
}

function StudioEvalsDatasetView({ file }: { file: StudioEvalCaseFile }) {
  const { agentId } = useStudioEvalsAgent()
  const navigate = useNavigate()
  const { user } = useStudioAuth()
  const [collapsed, toggleCollapsed] = useStudioRailCollapse('dataset-cases')
  const [chosenId, setChosenId] = useState<string | null>(null)
  const selected = file.cases.find(evalCase => evalCase.id === chosenId) ?? file.cases[0]
  return (
    <div className="evals-page">
      <div className="evals-detail-head">
        <StudioEvalsCrumbs items={[{ label: '← 数据集', onClick: () => void navigate(`/evals/${agentId}/datasets`) }, { label: file.file }]} />
        <div className="evals-detail-title-row">
          <div className="evals-detail-title-copy">
            <h1>{file.file}</h1>
            <span className="evals-detail-title-meta"><span>{file.cases.length} 条用例</span></span>
          </div>
        </div>
      </div>
      <div className={`evals-workbench-body ${collapsed ? 'cases-collapsed' : ''}`}>
        {collapsed
          ? <StudioCollapsedRail count={file.cases.length} label="用例" onExpand={toggleCollapsed} />
          : <StudioEvalsCaseList file={file} onCollapse={toggleCollapsed} onSelect={setChosenId} selectedId={selected?.id} />}
        <section aria-label="用例内容" className="evals-surface evals-case-editor">
          {selected === undefined
            ? <StudioEvalsEmpty title="未选择用例" />
            : <StudioEvalsCaseView canRun={canRunStudioEvals(user?.role)} evalCase={selected} key={selected.id} />}
        </section>
      </div>
    </div>
  )
}

/** The page of the case file the route names; the id is the file's path. */
export function StudioEvalsDatasetWorkbench() {
  const { datasetId = '' } = useParams<{ datasetId: string }>()
  const { agentId, caseFiles, casesError, reloadCases } = useStudioEvalsAgent()
  const navigate = useNavigate()
  const file = caseFiles?.find(candidate => candidate.file === datasetId)
  if (file !== undefined) return <StudioEvalsDatasetView file={file} key={file.file} />
  if (caseFiles === null) {
    return <div className="evals-page">{casesError === null ? <StudioEvalsEmpty title="载入中…" /> : <StudioEvalsLoadFailed error={casesError} onRetry={() => void reloadCases()} />}</div>
  }
  return (
    <div className="evals-page">
      <StudioEvalsEmpty detail={`数据集「${datasetId}」不存在或已删除`} title="找不到这个数据集">
        <button className="btn btn-sm" onClick={() => void navigate(`/evals/${agentId}/datasets`)} type="button">返回数据集</button>
      </StudioEvalsEmpty>
    </div>
  )
}
