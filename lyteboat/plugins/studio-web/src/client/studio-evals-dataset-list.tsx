/**
 * An agent's datasets, one row per case file under its `evals/`: the path, the
 * number of cases, and the pass rate of the agent's latest run over every
 * case. A file that does not load says why on its row. Files are edited in the
 * repository, so a row only opens its workbench.
 * @module @lyteboat/studio-web/client/studio-evals-dataset-list
 */

import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { StudioEvalCaseFile, StudioEvalRun } from '@lyteboat/contracts/studio'
import { studioEvalLatestFullRun, studioEvalPassRate } from './studio-evals-format.ts'
import { useStudioEvalsPaging } from './studio-evals-paging.ts'
import { StudioEvalsEmpty, StudioEvalsPagination, StudioEvalsScoreBar } from './studio-evals-primitives.tsx'
import { SearchIcon } from './studio-icons.tsx'
import { studioTextMatches } from './studio-text-filter.ts'

/** The workbench of a case file; its path holds a `/`, so it is encoded. */
function studioEvalDatasetPath(agentId: string, file: string): string {
  return `/evals/${agentId}/datasets/${encodeURIComponent(file)}`
}

function StudioEvalsDatasetRow({ file, latestRun, runsKnown, onOpen }: { file: StudioEvalCaseFile; latestRun: StudioEvalRun | undefined; runsKnown: boolean; onOpen(): void }) {
  const { error } = file
  const never = runsKnown ? '从未' : '—'
  return (
    <tr className="clickable" onClick={onOpen}>
      <td>
        <span className="evals-row-name">{file.file}</span>
        {error !== undefined && <span className="evals-pill evals-pill-err studio-evals-file-error" title={error}>加载失败：{error}</span>}
      </td>
      <td className="evals-mono-sm">{file.cases.length}</td>
      <td>
        {latestRun === undefined || file.cases.length === 0
          ? <span className="evals-muted">{never}</span>
          : <StudioEvalsScoreBar value={studioEvalPassRate(latestRun) ?? 0} />}
      </td>
    </tr>
  )
}

/** The Datasets tab's list; `runs` is null until the agent's runs are read. */
export function StudioEvalsDatasetList({ agentId, caseFiles, runs }: { agentId: string; caseFiles: readonly StudioEvalCaseFile[]; runs: readonly StudioEvalRun[] | null }) {
  const navigate = useNavigate()
  const [filter, setFilter] = useState('')
  const latestRun = useMemo(() => studioEvalLatestFullRun(runs ?? []), [runs])
  const visible = useMemo(() => caseFiles.filter(file => studioTextMatches(filter, [file.file])), [caseFiles, filter])
  const { rows, footer, toFirstPage } = useStudioEvalsPaging(visible)

  if (caseFiles.length === 0) return <div className="evals-list-page"><StudioEvalsEmpty title="暂无数据集" /></div>
  return (
    <div className="evals-list-page">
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
                <StudioEvalsDatasetRow file={file} key={file.file} latestRun={latestRun} onOpen={() => void navigate(studioEvalDatasetPath(agentId, file.file))} runsKnown={runs !== null} />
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
