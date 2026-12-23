/**
 * An agent's datasets, one row per case file under its `evals/`: the path, the
 * number of cases, and the share of them that passed in the agent's latest run
 * over every case. A file that does not load says why on its row. Files are edited in the
 * repository, so a row only opens its workbench.
 * @module @lyteboat/studio-web/client/studio-evals-dataset-list
 */

import { useCallback, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { StudioEvalCaseFile, StudioEvalCaseResult, StudioEvalRun } from '@lyteboat/contracts/studio'
import { studioApi } from './studio-api-client.ts'
import { useStudioReading } from './studio-call-state.ts'
import { studioEvalFilePassRate, studioEvalLatestFullRun } from './studio-evals-format.ts'
import { useStudioEvalsPaging } from './studio-evals-paging.ts'
import { StudioEvalsEmpty, StudioEvalsErrorCallout, StudioEvalsPagination, StudioEvalsScoreBar } from './studio-evals-primitives.tsx'
import { SearchIcon } from './studio-icons.tsx'
import { studioTextMatches } from './studio-text-filter.ts'

/** The workbench of a case file; its path holds a `/`, so it is encoded. */
function studioEvalDatasetPath(agentId: string, file: string): string {
  return `/evals/${agentId}/datasets/${encodeURIComponent(file)}`
}

/** @param results - the latest full run's cases, none when there is no such run; null until read. */
function StudioEvalsDatasetRow({ file, results, onOpen }: { file: StudioEvalCaseFile; results: readonly StudioEvalCaseResult[] | null; onOpen(): void }) {
  const { error } = file
  const passRate = results === null ? null : studioEvalFilePassRate(file, results)
  return (
    <tr className="clickable" onClick={onOpen}>
      <td>
        <span className="evals-row-name">{file.file}</span>
        {error !== undefined && <span className="evals-pill evals-pill-err studio-evals-file-error" title={error}>加载失败：{error}</span>}
      </td>
      <td className="evals-mono-sm">{file.cases.length}</td>
      <td>
        {passRate === null
          ? <span className="evals-muted">{results === null ? '—' : '从未'}</span>
          : <StudioEvalsScoreBar value={passRate} />}
      </td>
    </tr>
  )
}

/** The Datasets tab's list; `runs` is null until the agent's runs are read. */
export function StudioEvalsDatasetList({ agentId, caseFiles, runs }: { agentId: string; caseFiles: readonly StudioEvalCaseFile[]; runs: readonly StudioEvalRun[] | null }) {
  const navigate = useNavigate()
  const [filter, setFilter] = useState('')
  // Read with every reading of the runs, so a refresh also tries again what failed.
  const readResults = useCallback(async () => {
    if (runs === null) return null
    const latest = studioEvalLatestFullRun(runs)
    return latest === undefined ? [] : (await studioApi.evalRun(latest.runId)).cases
  }, [runs])
  const { answer: results, error: resultsError } = useStudioReading(readResults)
  const visible = useMemo(() => caseFiles.filter(file => studioTextMatches(filter, [file.file])), [caseFiles, filter])
  const { rows, footer, toFirstPage } = useStudioEvalsPaging(visible)

  if (caseFiles.length === 0) return <div className="evals-list-page"><StudioEvalsEmpty title="暂无数据集" /></div>
  return (
    <div className="evals-list-page">
      {resultsError !== null && <StudioEvalsErrorCallout label="最近运行读取失败" message={resultsError} />}
      <div className="evals-list-head">
        <label className="evals-input evals-search-input" style={{ width: 240 }}>
          <SearchIcon />
          <input
            aria-label="筛选数据集"
            onChange={(event) => {
              setFilter(event.target.value)
              toFirstPage()
            }}
            placeholder="筛选"
            value={filter}
          />
        </label>
      </div>
      <div className="evals-list-body">
        <div className="evals-list-scroll">
          <table className="evals-tbl">
            <thead>
              <tr>
                <th style={{ minWidth: 120 }}>数据集</th>
                <th style={{ minWidth: 50 }}>用例</th>
                <th style={{ minWidth: 120 }}>最近运行</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(file => (
                <StudioEvalsDatasetRow file={file} key={file.file} onOpen={() => void navigate(studioEvalDatasetPath(agentId, file.file))} results={results} />
              ))}
              {visible.length === 0 && <tr><td colSpan={3}><StudioEvalsEmpty title="没有匹配的数据集" /></td></tr>}
            </tbody>
          </table>
        </div>
        <StudioEvalsPagination {...footer} />
      </div>
    </div>
  )
}
