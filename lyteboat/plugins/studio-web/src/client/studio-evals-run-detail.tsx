/**
 * One run at `/evals/:agentId/runs/:runId`: the head (its id, status, case
 * files, and age; for editors and admins stop, run again, run the failed cases
 * again, and delete; the export for anyone), why it broke, the pass-rate bar,
 * the results per case, its progress, and how it was run. While it runs it is
 * read again every two seconds, and the agent's list once more when it stops.
 * @module @lyteboat/studio-web/client/studio-evals-run-detail
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import type { StudioEvalRun, StudioEvalRunDetail } from '@lyteboat/contracts/studio'
import { studioApi, studioErrorMessage } from './studio-api-client.ts'
import { canRunStudioEvals, useStudioAuth } from './studio-auth-context.tsx'
import { useStudioReading } from './studio-call-state.ts'
import { downloadStudioFile } from './studio-code-body.tsx'
import { useStudioAlert, useStudioConfirm } from './studio-confirm-dialog.tsx'
import { useStudioEvalsAgent } from './studio-evals-agent-scope.tsx'
import {
  formatStudioEvalAge, formatStudioEvalDuration, STUDIO_EVAL_MODE_LABELS, studioEvalAgentVersion, studioEvalModelLabel, studioEvalPassRate, studioEvalShortDigest,
} from './studio-evals-format.ts'
import { StudioEvalsExportIcon } from './studio-evals-icons.tsx'
import { StudioEvalsConfigRow, StudioEvalsCrumbs, StudioEvalsEmpty, StudioEvalsErrorCallout, StudioEvalsStatusPill } from './studio-evals-primitives.tsx'
import { StudioEvalsRunCases } from './studio-evals-run-cases.tsx'
import { StudioEvalsRunFilesText } from './studio-evals-run-list.tsx'
import { StudioEvalsRunProgress } from './studio-evals-run-progress.tsx'

const STUDIO_EVAL_RUN_POLL_MS = 2000

/** The run's detail, read on mount and every two seconds while it runs; the agent's list is read again once it stops. */
function useStudioEvalRunDetail(runId: string): { detail: StudioEvalRunDetail | null; error: string | null; reload(): Promise<void> } {
  const { reloadRuns } = useStudioEvalsAgent()
  const { answer: detail, error, reload } = useStudioReading(useCallback(() => studioApi.evalRun(runId), [runId]))
  const sawRunning = useRef(false)
  const status = detail?.run.status

  useEffect(() => {
    if (status !== 'running') return undefined
    const timer = window.setInterval(() => void reload(), STUDIO_EVAL_RUN_POLL_MS)
    return () => window.clearInterval(timer)
  }, [status, reload])

  useEffect(() => {
    if (status === 'running') sawRunning.current = true
    else if (status !== undefined && sawRunning.current) {
      sawRunning.current = false
      void reloadRuns()
    }
  }, [status, reloadRuns])

  return { detail, error, reload }
}

/** Stop, run again, and delete for the run shown; a refusal is said in a dialog. */
function useStudioEvalRunActions(run: StudioEvalRun, reload: () => Promise<void>) {
  const { agentId, reloadRuns } = useStudioEvalsAgent()
  const navigate = useNavigate()
  const confirm = useStudioConfirm()
  const alert = useStudioAlert()
  const [stopping, setStopping] = useState(false)
  const [starting, setStarting] = useState(false)

  const stop = async (): Promise<void> => {
    setStopping(true)
    try {
      await studioApi.stopEvalRun(run.runId)
    } catch (error: unknown) {
      setStopping(false)
      await alert({ title: '停止运行失败', message: studioErrorMessage(error), tone: 'danger' })
      return
    }
    await reload()
  }
  const rerun = async (caseIds: string[] | undefined): Promise<void> => {
    setStarting(true)
    try {
      const next = await studioApi.startEvalRun({
        agentId: run.agentId,
        mode: run.mode,
        ...run.from === undefined ? {} : { from: run.from },
        ...caseIds === undefined ? {} : { caseIds },
      })
      void navigate(`/evals/${agentId}/runs/${encodeURIComponent(next.runId)}`)
      void reloadRuns()
    } catch (error: unknown) {
      setStarting(false)
      await alert({ title: '启动运行失败', message: studioErrorMessage(error), tone: 'danger' })
    }
  }
  const remove = async (): Promise<void> => {
    if (!await confirm({ title: '删除运行', message: `删除运行「${run.runId}」？删除后不能恢复。`, tone: 'danger', confirmLabel: '删除' })) return
    try {
      await studioApi.deleteEvalRun(run.runId)
    } catch (error: unknown) {
      await alert({ title: '删除运行失败', message: studioErrorMessage(error), tone: 'danger' })
      return
    }
    await reloadRuns()
    void navigate(`/evals/${agentId}/runs`)
  }
  return { stopping, starting, stop, rerun, remove }
}

function StudioEvalsRunButtons({ detail, reload }: { detail: StudioEvalRunDetail; reload(): Promise<void> }) {
  const { run, cases } = detail
  const { user } = useStudioAuth()
  const canRun = canRunStudioEvals(user?.role)
  const { stopping, starting, stop, rerun, remove } = useStudioEvalRunActions(run, reload)
  const running = run.status === 'running'
  const failed = cases.filter(result => !result.pass).map(result => result.caseId)
  return (
    <div className="evals-detail-actions">
      {canRun && running && (
        <button className="btn btn-sm" disabled={stopping} onClick={() => void stop()} title="停止运行：没跑完的用例不再跑，也没有结果" type="button">{stopping ? '停止中…' : '停止'}</button>
      )}
      {canRun && (
        <button className="btn btn-sm" disabled={starting || running} onClick={() => void rerun(run.caseIds)} title={running ? '等这次运行结束后再重新运行' : undefined} type="button">重新运行</button>
      )}
      {canRun && !running && failed.length > 0 && (
        <button className="btn btn-sm studio-evals-rerun-failed" disabled={starting} onClick={() => void rerun(failed)} title={`只跑没通过的 ${String(failed.length)} 条用例`} type="button">重跑未通过的用例</button>
      )}
      <button
        className="btn btn-sm"
        onClick={() => downloadStudioFile(`run-${run.runId}.json`, `${JSON.stringify(detail, null, 2)}\n`, 'application/json')}
        title="把本次运行的结果（指标和逐条用例）导出成 JSON"
        type="button"
      >
        <StudioEvalsExportIcon /> 导出
      </button>
      {canRun && <button className="btn btn-sm" disabled={running} onClick={() => void remove()} title={running ? '先停止，再删除' : undefined} type="button">删除</button>}
    </div>
  )
}

function StudioEvalsRunHead({ detail, reload }: { detail: StudioEvalRunDetail; reload(): Promise<void> }) {
  const { run } = detail
  const { agentId, caseFiles } = useStudioEvalsAgent()
  const navigate = useNavigate()
  return (
    <div className="evals-detail-head">
      <StudioEvalsCrumbs items={[{ label: '← 运行记录', onClick: () => void navigate(`/evals/${agentId}/runs`) }, { label: run.runId }]} />
      <div className="evals-detail-title-row">
        <div className="evals-detail-title-copy">
          <h1>{run.runId}</h1>
          <StudioEvalsStatusPill reason={run.error} status={run.status} />
          <span className="evals-detail-title-meta">
            <span>数据集 <span className="evals-mono-sm"><StudioEvalsRunFilesText caseFiles={caseFiles ?? []} run={run} /></span></span>
            <span className="sep">·</span>
            <span>{formatStudioEvalAge(run.startedAt)}运行</span>
          </span>
        </div>
        <StudioEvalsRunButtons detail={detail} reload={reload} />
      </div>
    </div>
  )
}

/** The pass-rate bar; a run without results shows no rate. */
function StudioEvalsRunHero({ run, passed, failed }: { run: StudioEvalRun; passed: number; failed: number }) {
  const rate = studioEvalPassRate(run)
  const total = run.cases.total ?? passed + failed
  return (
    <section aria-label="通过率汇总" className="evals-surface evals-run-hero">
      <div className="evals-run-hero-score"><span className="evals-run-hero-score-num">{rate === null ? '—' : `${(rate * 100).toFixed(0)}%`}</span></div>
      <div style={{ display: 'flex', gap: 4 }}>
        <span className="evals-pill evals-pill-ok" style={{ fontSize: 'var(--fs-xs)' }}>✓ {passed}</span>
        <span className="evals-pill evals-pill-err" style={{ fontSize: 'var(--fs-xs)' }}>✗ {failed}</span>
        <span className="evals-pill" style={{ fontSize: 'var(--fs-xs)' }}>Σ {total}</span>
      </div>
      <div className="evals-run-hero-spacer" />
    </section>
  )
}

function StudioEvalsRunConfig({ run }: { run: StudioEvalRun }) {
  const { agentId } = useStudioEvalsAgent()
  const { agent, model, from, caseIds, turns, checks } = run
  const caseText = caseIds === undefined ? '全部' : caseIds.join('、')
  return (
    <article className="evals-surface">
      <header className="evals-surface-head"><span className="evals-surface-head-title">运行配置</span></header>
      <div className="evals-config-rows">
        <StudioEvalsConfigRow name="模式">{STUDIO_EVAL_MODE_LABELS[run.mode]}</StudioEvalsConfigRow>
        {from !== undefined && (
          <StudioEvalsConfigRow mono name="来源" title={from}><Link className="studio-evals-source" to={`/evals/${agentId}/runs/${encodeURIComponent(from)}`}>{from}</Link></StudioEvalsConfigRow>
        )}
        <StudioEvalsConfigRow mono={caseIds !== undefined} name="用例" title={caseText}>{caseText}</StudioEvalsConfigRow>
        <StudioEvalsConfigRow mono name="智能体版本">{studioEvalAgentVersion(agent)}</StudioEvalsConfigRow>
        <StudioEvalsConfigRow mono name="配置指纹" title={agent?.digest}>{agent === undefined ? '未记录' : studioEvalShortDigest(agent.digest)}</StudioEvalsConfigRow>
        <StudioEvalsConfigRow mono name="模型">{model === undefined ? '未记录' : studioEvalModelLabel(model)}</StudioEvalsConfigRow>
        <StudioEvalsConfigRow name="启动人">{run.startedBy ?? '未记录'}</StudioEvalsConfigRow>
        {turns !== undefined && <StudioEvalsConfigRow name="通过的轮次">{turns.passed}/{turns.total}</StudioEvalsConfigRow>}
        {checks !== undefined && <StudioEvalsConfigRow name="通过的检查">{checks.passed}/{checks.total}</StudioEvalsConfigRow>}
        <StudioEvalsConfigRow name="开始" title={new Date(run.startedAt).toISOString()}>{formatStudioEvalAge(run.startedAt)}</StudioEvalsConfigRow>
        {run.durationMs !== undefined && <StudioEvalsConfigRow name="总耗时">{formatStudioEvalDuration(run.durationMs)}</StudioEvalsConfigRow>}
      </div>
    </article>
  )
}

function StudioEvalsRunDetailView({ runId }: { runId: string }) {
  const { agentId } = useStudioEvalsAgent()
  const navigate = useNavigate()
  const { detail, error, reload } = useStudioEvalRunDetail(runId)

  if (detail === null) {
    return (
      <div className="evals-page">
        {error === null ? <StudioEvalsEmpty title="载入中…" /> : (
          <StudioEvalsEmpty detail={error} title="找不到这条运行">
            <button className="btn btn-sm" onClick={() => void navigate(`/evals/${agentId}/runs`)} type="button">返回运行记录</button>
          </StudioEvalsEmpty>
        )}
      </div>
    )
  }
  const { run, cases } = detail
  const passed = cases.filter(result => result.pass).length
  return (
    <div className="evals-page">
      <StudioEvalsRunHead detail={detail} reload={reload} />
      <div className="evals-run-body">
        {run.error !== undefined && <StudioEvalsErrorCallout label="运行出错" message={run.error} />}
        {error !== null && <StudioEvalsErrorCallout label="刷新失败" message={error} />}
        <StudioEvalsRunHero failed={cases.length - passed} passed={passed} run={run} />
        <div className="evals-run-grid">
          <StudioEvalsRunCases cases={cases} run={run} />
          <aside aria-label="运行信息" className="evals-inspector">
            <StudioEvalsRunProgress cases={cases} run={run} />
            <StudioEvalsRunConfig run={run} />
          </aside>
        </div>
      </div>
    </div>
  )
}

/** The page at `/evals/:agentId/runs/:runId`; another run mounts a fresh view. */
export function StudioEvalsRunDetail() {
  const { runId } = useParams<{ runId: string }>()
  if (runId === undefined) return <div className="evals-page"><StudioEvalsEmpty title="找不到这条运行" /></div>
  return <StudioEvalsRunDetailView key={runId} runId={runId} />
}
