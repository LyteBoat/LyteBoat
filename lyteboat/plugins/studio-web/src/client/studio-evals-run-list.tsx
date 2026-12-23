/**
 * An agent's runs, newest first: a row per run (its id, and the cases when it
 * ran only some; its status, mode, the case files it covers, pass rate, and
 * age), filter chips by status, and a menu that deletes it. Checking rows
 * swaps the chips for the selection's actions: comparing exactly two runs that
 * have results, the older one as the baseline, and deleting (editors and
 * admins, after a confirmation). A running run shows its progress and can be
 * neither; while one is listed, the list is read again every two seconds.
 * @module @lyteboat/studio-web/client/studio-evals-run-list
 */

import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { StudioEvalCaseFile, StudioEvalRun, StudioEvalRunStatus } from '@lyteboat/contracts/studio'
import { studioApi, studioErrorMessage } from './studio-api-client.ts'
import { canRunStudioEvals, useStudioAuth } from './studio-auth-context.tsx'
import { useStudioAlert, useStudioConfirm } from './studio-confirm-dialog.tsx'
import { formatStudioEvalAge, STUDIO_EVAL_MODE_LABELS, studioEvalPassRate, studioEvalRunFiles, studioEvalRunProgress, studioEvalRunWritten } from './studio-evals-format.ts'
import { useStudioEvalsPaging } from './studio-evals-paging.ts'
import { StudioEvalsEmpty, StudioEvalsFilterChip, StudioEvalsPagination, StudioEvalsScoreBar, StudioEvalsStatusPill } from './studio-evals-primitives.tsx'
import { StudioOverflowMenu } from './studio-overflow-menu.tsx'
import { toggledStudioSet } from './studio-toggled-set.ts'

type StudioEvalsRunFilter = 'all' | 'completed' | 'running' | 'failed'

const STUDIO_EVAL_RUN_FILTERS: readonly (readonly [StudioEvalsRunFilter, string])[] = [
  ['all', '全部'], ['completed', '已完成'], ['running', '运行中'], ['failed', '失败'],
]
const STUDIO_EVAL_RUN_FILTER_OF: Readonly<Record<StudioEvalRunStatus, StudioEvalsRunFilter>> = {
  running: 'running',
  passed: 'completed',
  failed: 'completed',
  error: 'failed',
  stopped: 'failed',
  interrupted: 'failed',
  incomplete: 'failed',
}
const STUDIO_EVAL_RUNS_POLL_MS = 2000

/** What a run ran over, in one cell: its case file, or how many; the run's own case ids are on its first cell. */
export function StudioEvalsRunFilesText({ run, caseFiles }: { run: StudioEvalRun; caseFiles: readonly StudioEvalCaseFile[] }) {
  const files = studioEvalRunFiles(run, caseFiles)
  const [first] = files
  if (first === undefined) return <span className="evals-muted">—</span>
  return files.length === 1 ? first : <span title={files.join('\n')}>{files.length} 个文件</span>
}

function StudioEvalsRunPassCell({ run }: { run: StudioEvalRun }) {
  if (run.status === 'running') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: 140 }}>
        <div className="evals-score-bar">
          <div className="evals-score-bar-fill" style={{ width: `${String(studioEvalRunProgress(run) * 100)}%` }} />
        </div>
        <span className="evals-muted evals-mono-sm">运行中… {run.cases.done}{run.cases.total === undefined ? '' : ` / ${String(run.cases.total)}`}</span>
      </div>
    )
  }
  const rate = studioEvalPassRate(run)
  return rate === null ? <span className="evals-muted">—</span> : <StudioEvalsScoreBar value={rate} />
}

function StudioEvalsRunRow({ run, caseFiles, selected, canRun, onToggle, onOpen, onDelete }: {
  run: StudioEvalRun
  caseFiles: readonly StudioEvalCaseFile[]
  selected: boolean
  canRun: boolean
  onToggle(): void
  onOpen(): void
  onDelete(): void
}) {
  const running = run.status === 'running'
  return (
    <tr className={`clickable ${selected ? 'row-selected' : ''}`} onClick={onOpen}>
      <td onClick={(event) => {
        event.stopPropagation()
        if (!running) onToggle()
      }}
      >
        <input
          aria-label={`选择运行 ${run.runId}`}
          checked={selected}
          disabled={running}
          readOnly
          style={{ cursor: running ? 'not-allowed' : 'pointer', opacity: running ? 0.3 : 1 }}
          title={running ? '还在运行，不能对比或删除' : undefined}
          type="checkbox"
        />
      </td>
      <td>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="evals-row-name">{run.runId}</span>
          {run.caseIds !== undefined && <span className="evals-mono-sm evals-muted" title={run.caseIds.join('\n')}>只跑 {run.caseIds.length === 1 ? run.caseIds[0] : `${String(run.caseIds.length)} 条用例`}</span>}
        </div>
      </td>
      <td><StudioEvalsStatusPill reason={run.error} status={run.status} /></td>
      <td>
        <span>{STUDIO_EVAL_MODE_LABELS[run.mode]}</span>
        {run.from !== undefined && <span className="evals-muted" style={{ fontSize: 'var(--fs-xs)', marginLeft: 6 }}>来自 {run.from}</span>}
      </td>
      <td><StudioEvalsRunFilesText caseFiles={caseFiles} run={run} /></td>
      <td><StudioEvalsRunPassCell run={run} /></td>
      <td className="evals-muted evals-cell-time" title={new Date(run.startedAt).toISOString()}>{formatStudioEvalAge(run.startedAt)}</td>
      <td>
        <div onClick={event => event.stopPropagation()} style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
          {canRun && <StudioOverflowMenu items={[{ key: 'delete', label: '删除', disabled: running, onSelect: onDelete }]} label={`运行 ${run.runId} 的操作`} />}
        </div>
      </td>
    </tr>
  )
}

function StudioEvalsRunSelection({ chosen, canRun, onCompare, onDelete, onClear }: {
  chosen: readonly StudioEvalRun[]
  canRun: boolean
  onCompare(): void
  onDelete(): void
  onClear(): void
}) {
  const written = chosen.every(studioEvalRunWritten)
  const reason = chosen.length !== 2 ? '选中 2 条运行才能对比' : written ? '并排对比这两条运行' : '没有结果的运行不能对比'
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{ fontSize: 'var(--fs-base)', fontWeight: 500 }}>已选 {chosen.length} 条</span>
      <button className="btn btn-sm btn-accent" disabled={chosen.length !== 2 || !written} onClick={onCompare} title={reason} type="button">对比 2 条运行</button>
      {canRun && <button className="btn btn-sm" onClick={onDelete} type="button">删除</button>}
      <button className="btn btn-sm btn-ghost" onClick={onClear} type="button">清除选择</button>
    </div>
  )
}

function StudioEvalsRunFilterChips({ runs, filter, onFilter }: { runs: readonly StudioEvalRun[]; filter: StudioEvalsRunFilter; onFilter(filter: StudioEvalsRunFilter): void }) {
  const count = (item: StudioEvalsRunFilter): number => item === 'all' ? runs.length : runs.filter(run => STUDIO_EVAL_RUN_FILTER_OF[run.status] === item).length
  return (
    <div style={{ display: 'flex', gap: 4 }}>
      {STUDIO_EVAL_RUN_FILTERS.map(([item, label]) => (
        <StudioEvalsFilterChip active={filter === item} key={item} onClick={() => onFilter(item)}>{label} {count(item)}</StudioEvalsFilterChip>
      ))}
    </div>
  )
}

function StudioEvalsRunTableHead({ allChecked, someChecked, disabled, onToggleAll }: { allChecked: boolean; someChecked: boolean; disabled: boolean; onToggleAll(): void }) {
  return (
    <thead>
      <tr>
        <th style={{ width: 32 }}>
          <input
            aria-label="全选本页运行"
            checked={allChecked}
            disabled={disabled}
            onChange={onToggleAll}
            ref={(element) => { if (element !== null) element.indeterminate = someChecked }}
            style={{ cursor: 'pointer' }}
            type="checkbox"
          />
        </th>
        <th style={{ minWidth: 120 }}>运行</th>
        <th style={{ minWidth: 70 }}>状态</th>
        <th style={{ minWidth: 120 }}>模式</th>
        <th style={{ minWidth: 100 }}>数据集</th>
        <th style={{ minWidth: 130 }}>通过率</th>
        <th style={{ minWidth: 70 }}>时间</th>
        <th aria-label="操作" style={{ width: 36 }} />
      </tr>
    </thead>
  )
}

/** Deleting runs one by one, after a confirmation; the ones that stay are named with why. */
function useStudioEvalRunDeletion(onDeleted: () => Promise<void>): (runIds: readonly string[], question: { title: string; message: string }) => Promise<void> {
  const confirm = useStudioConfirm()
  const alert = useStudioAlert()
  return async (runIds, question) => {
    if (!await confirm({ ...question, tone: 'danger', confirmLabel: '删除' })) return
    const failures: string[] = []
    for (const runId of runIds) {
      try {
        await studioApi.deleteEvalRun(runId)
      } catch (error: unknown) {
        failures.push(`${runId}：${studioErrorMessage(error)}`)
      }
    }
    await onDeleted()
    if (failures.length > 0) await alert({ title: '部分运行记录删除失败', message: `${String(failures.length)} 条运行记录删除失败（${failures.join('、')}）`, tone: 'danger' })
  }
}

/** The runs tab's list; `onChange` reads the runs again. */
export function StudioEvalsRunList({ agentId, runs, caseFiles, onChange }: {
  agentId: string
  runs: readonly StudioEvalRun[]
  caseFiles: readonly StudioEvalCaseFile[]
  onChange(): Promise<void>
}) {
  const navigate = useNavigate()
  const { user } = useStudioAuth()
  const canRun = canRunStudioEvals(user?.role)
  const [filter, setFilter] = useState<StudioEvalsRunFilter>('all')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const clear = (): void => setSelected(new Set())
  const remove = useStudioEvalRunDeletion(async () => {
    clear()
    await onChange()
  })
  const anyRunning = runs.some(run => run.status === 'running')
  useEffect(() => {
    if (!anyRunning) return undefined
    const timer = window.setInterval(() => void onChange(), STUDIO_EVAL_RUNS_POLL_MS)
    return () => window.clearInterval(timer)
  }, [anyRunning, onChange])

  const visible = useMemo(() => runs.filter(run => filter === 'all' || STUDIO_EVAL_RUN_FILTER_OF[run.status] === filter), [runs, filter])
  const { rows, footer, toFirstPage } = useStudioEvalsPaging(visible)
  const chosen = runs.filter(run => selected.has(run.runId))
  const selectable = rows.filter(run => run.status !== 'running').map(run => run.runId)
  const allChecked = selectable.length > 0 && selectable.every(runId => selected.has(runId))
  const someChecked = !allChecked && selectable.some(runId => selected.has(runId))
  const toggleAll = (): void => setSelected(previous => new Set(allChecked ? [...previous].filter(runId => !selectable.includes(runId)) : [...previous, ...selectable]))
  const compare = (): void => {
    const [older, newer] = chosen.toSorted((a, b) => a.startedAt - b.startedAt)
    if (older === undefined || newer === undefined) return
    void navigate(`/evals/${agentId}/compare?a=${encodeURIComponent(older.runId)}&b=${encodeURIComponent(newer.runId)}`)
  }

  if (runs.length === 0) return <div className="evals-list-page"><StudioEvalsEmpty title="暂无运行记录" /></div>
  return (
    <div className="evals-list-page">
      <div className="evals-list-head">
        {chosen.length === 0
          ? (
            <StudioEvalsRunFilterChips
              filter={filter}
              onFilter={(item) => {
                setFilter(item)
                toFirstPage()
              }}
              runs={runs}
            />
          )
          : (
            <StudioEvalsRunSelection
              canRun={canRun}
              chosen={chosen}
              onClear={clear}
              onCompare={compare}
              onDelete={() => void remove(chosen.map(run => run.runId), { title: '删除运行记录', message: `删除选中的 ${String(chosen.length)} 条运行记录？删除后不能恢复。` })}
            />
          )}
      </div>
      <div className="evals-list-body">
        <div className="evals-list-scroll">
          <table className="evals-tbl">
            <StudioEvalsRunTableHead allChecked={allChecked} disabled={selectable.length === 0} onToggleAll={toggleAll} someChecked={someChecked} />
            <tbody>
              {rows.map(run => (
                <StudioEvalsRunRow
                  canRun={canRun}
                  caseFiles={caseFiles}
                  key={run.runId}
                  onDelete={() => void remove([run.runId], { title: '删除运行', message: `删除运行「${run.runId}」？删除后不能恢复。` })}
                  onOpen={() => void navigate(`/evals/${agentId}/runs/${encodeURIComponent(run.runId)}`)}
                  onToggle={() => setSelected(previous => toggledStudioSet(previous, run.runId))}
                  run={run}
                  selected={selected.has(run.runId)}
                />
              ))}
              {visible.length === 0 && <tr><td colSpan={8}><StudioEvalsEmpty title="没有匹配的运行记录" /></td></tr>}
            </tbody>
          </table>
        </div>
        <StudioEvalsPagination {...footer} />
      </div>
    </div>
  )
}
