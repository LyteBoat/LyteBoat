/**
 * A run's progress card: the cases done over the total on a bar, and a
 * terminal-style line per case result (the tools called, the verdict, the
 * first failed check). The log stays at its end while results arrive, unless
 * the reader scrolled up.
 * @module @lyteboat/studio-web/client/studio-evals-run-progress
 */

import { useLayoutEffect, useRef } from 'react'
import type { StudioEvalCaseResult, StudioEvalRun } from '@lyteboat/contracts/studio'
import { studioEvalCheckLabel, studioEvalFailingChecks } from './studio-evals-check-copy.ts'
import { studioEvalPassedTurns } from './studio-evals-format.ts'
import { StudioEvalsStatusPill } from './studio-evals-primitives.tsx'

/** How close to its end a log still counts as read to the end, in pixels. */
const STUDIO_EVAL_LOG_END_PX = 4
const STUDIO_EVAL_LOG_CASE_ID_LENGTH = 8

function StudioEvalsProgressLine({ result, index }: { result: StudioEvalCaseResult; index: number }) {
  const tools = result.turns.flatMap(turn => turn.observed.tools).join(' → ')
  const [failing] = studioEvalFailingChecks(result)
  const verdict = result.pass ? 'ok' : 'err'
  const turns = result.turns.length > 1 ? ` · ${String(studioEvalPassedTurns(result))}/${String(result.turns.length)}` : ''
  return (
    <div className={`evals-run-progress-term-line ${verdict}`}>
      <span className="seq">{String(index + 1).padStart(3, '0')}</span>{' '}
      <span className="case-id" title={result.caseId}>{result.caseId.slice(0, STUDIO_EVAL_LOG_CASE_ID_LENGTH)}</span>{' '}
      <span className="chain">{tools === '' ? '∅' : tools}</span>{' '}
      <span className={`tag ${verdict}`}>{result.pass ? '✓ 通过' : '✗ 未通过'}{turns}</span>
      {failing !== undefined && <span className="fail-reason"> — {studioEvalCheckLabel(failing)}</span>}
    </div>
  )
}

function StudioEvalsProgressLog({ cases, running }: { cases: readonly StudioEvalCaseResult[]; running: boolean }) {
  const logRef = useRef<HTMLDivElement>(null)
  const scrolledUp = useRef(false)

  useLayoutEffect(() => {
    const log = logRef.current
    if (log !== null && !scrolledUp.current) log.scrollTop = log.scrollHeight
  }, [cases.length])

  return (
    <div
      aria-label="逐条用例执行日志"
      aria-live="polite"
      className="evals-run-progress-term theme-rail"
      onScroll={({ currentTarget }) => { scrolledUp.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight >= STUDIO_EVAL_LOG_END_PX }}
      ref={logRef}
      role="log"
    >
      {cases.length === 0 && (
        <div className="evals-run-progress-term-line muted">
          <span className="prompt">$</span> {running ? '跑完后列出逐条结果…' : '没有用例记录'}
        </div>
      )}
      {cases.map((result, index) => <StudioEvalsProgressLine index={index} key={result.caseId} result={result} />)}
    </div>
  )
}

/** The card; a run's case results arrive together, when it is written. */
export function StudioEvalsRunProgress({ run, cases }: { run: StudioEvalRun; cases: readonly StudioEvalCaseResult[] }) {
  const running = run.status === 'running'
  const { done, total } = run.cases
  const pct = total === undefined || total === 0 ? (running ? 0 : 100) : Math.min(100, Math.round((done / total) * 100))
  return (
    <article className="evals-surface evals-run-progress">
      <header className="evals-surface-head">
        <span className="evals-surface-head-title">运行进度</span>
        <StudioEvalsStatusPill reason={run.error} status={run.status} />
      </header>
      <div className="evals-run-progress-body">
        <div aria-valuemax={100} aria-valuemin={0} aria-valuenow={pct} className="evals-run-progress-bar" role="progressbar">
          <div className={`evals-run-progress-fill ${running ? 'running' : ''}`} style={{ width: `${String(pct)}%` }} />
        </div>
        <div className="evals-run-progress-meta">
          <span className="evals-mono-sm">{done}{total === undefined ? '' : ` / ${String(total)}`} 条用例</span>
          <span className="evals-muted evals-mono-sm">{pct}%</span>
        </div>
        <StudioEvalsProgressLog cases={cases} running={running} />
      </div>
    </article>
  )
}
