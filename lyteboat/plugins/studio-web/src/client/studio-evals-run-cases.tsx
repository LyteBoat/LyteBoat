/**
 * A run's results per case: its turns, the first message, the verdict with
 * the turns passed, and the checks it failed, filterable to the passed or the
 * failed ones. A case opens into its turns, each with the message, what the
 * agent did and answered, what else the turn showed (skill, cards, outcome,
 * model requests), and why it failed.
 * @module @lyteboat/studio-web/client/studio-evals-run-cases
 */

import { Fragment, useMemo, useState } from 'react'
import type { StudioEvalCaseResult, StudioEvalRun, StudioEvalTurnResult } from '@lyteboat/contracts/studio'
import { STUDIO_EVAL_OUTCOME_LABELS, studioEvalCheckLabel, studioEvalFailingChecks } from './studio-evals-check-copy.ts'
import { studioEvalPassedTurns } from './studio-evals-format.ts'
import { StudioEvalsEmpty, StudioEvalsFilterChip } from './studio-evals-primitives.tsx'
import { StudioEvalsTurnBadge, StudioEvalsTurnFailPanel, StudioEvalsTurnGutter, StudioEvalsTurnTrace, StudioEvalsTurnUserEcho, StudioEvalsVerdictPill } from './studio-evals-turn-atoms.tsx'
import { CheckIcon, CloseIcon } from './studio-icons.tsx'

type StudioEvalsCaseFilter = 'all' | 'passed' | 'failed'

const STUDIO_EVAL_CASE_COLUMNS = 6

function studioEvalObservedText({ skill, cards, outcome, modelRequests }: StudioEvalTurnResult['observed']): string {
  return [
    `技能 ${skill ?? '无'}`,
    `卡片 ${cards.length === 0 ? '无' : cards.join('、')}`,
    STUDIO_EVAL_OUTCOME_LABELS[outcome],
    `模型请求 ${String(modelRequests)} 次`,
  ].join(' · ')
}

function StudioEvalsTurnResultCard({ turn }: { turn: StudioEvalTurnResult }) {
  const state = turn.pass ? 'pass' : 'fail'
  return (
    <div className={`evals-turn-card evals-turn-card-${state}`}>
      <StudioEvalsTurnGutter state={state} turn={turn.turn} />
      <div className="evals-turn-body">
        <div className="evals-turn-section">
          <div className="evals-turn-section-head"><span className="evals-kicker">用户</span></div>
          <StudioEvalsTurnUserEcho text={turn.message} />
        </div>
        <div className="evals-turn-section">
          <div className="evals-turn-section-head"><span className="evals-kicker">助手</span></div>
          <StudioEvalsTurnTrace turn={turn} />
          <span className="evals-kicker-meta studio-evals-observed">{studioEvalObservedText(turn.observed)}</span>
        </div>
        <StudioEvalsTurnFailPanel turn={turn} />
      </div>
    </div>
  )
}

function StudioEvalsFailingCell({ checks }: { checks: readonly string[] }) {
  const [first] = checks
  if (first === undefined) return <span className="evals-muted">—</span>
  return (
    <div className="evals-fail-cell" title={checks.join('\n')}>
      <span className="evals-fail-tag">{studioEvalCheckLabel(first)}</span>
      {checks.length > 1 && <span className="evals-fail-more">+{checks.length - 1} 项</span>}
    </div>
  )
}

function StudioEvalsCaseResultRow({ result, open, onToggle }: { result: StudioEvalCaseResult; open: boolean; onToggle(): void }) {
  const message = result.turns[0]?.message ?? ''
  const preview = message === '' ? '（未记录输入）' : message
  return (
    <>
      <tr aria-expanded={open} className={`clickable${open ? ' row-open' : ''}`} onClick={onToggle}>
        <td style={{ textAlign: 'center' }}><span aria-hidden="true" className="evals-expand-arrow">{open ? '▼' : '▶'}</span></td>
        <td className="evals-tbl-cell-trunc"><span className="evals-mono-sm" title={result.caseId}>{result.caseId}</span></td>
        <td><StudioEvalsTurnBadge count={result.turns.length} /></td>
        <td>
          <div style={{ fontSize: 'var(--fs-base)', lineHeight: 1.35, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={preview}>{preview}</div>
        </td>
        <td style={{ whiteSpace: 'nowrap' }}><StudioEvalsVerdictPill pass={result.pass} passedTurns={studioEvalPassedTurns(result)} turnCount={result.turns.length} /></td>
        <td><StudioEvalsFailingCell checks={studioEvalFailingChecks(result)} /></td>
      </tr>
      {open && (
        <tr>
          <td colSpan={STUDIO_EVAL_CASE_COLUMNS} style={{ padding: 0 }}>
            <div className="evals-case-drawer">
              {result.turns.map((turn, index) => (
                <Fragment key={turn.turn}>
                  {index > 0 && <div aria-hidden="true" className="evals-turn-conn" />}
                  <StudioEvalsTurnResultCard turn={turn} />
                </Fragment>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

/** The per-case surface of a run; a run has no results until it is written. */
export function StudioEvalsRunCases({ run, cases }: { run: StudioEvalRun; cases: readonly StudioEvalCaseResult[] }) {
  const [filter, setFilter] = useState<StudioEvalsCaseFilter>('all')
  const [openCase, setOpenCase] = useState<string | null>(null)
  const passed = cases.filter(result => result.pass).length
  const visible = useMemo(() => cases.filter(result => filter === 'all' || result.pass === (filter === 'passed')), [cases, filter])
  const emptyTitle = cases.length > 0 ? '没有匹配的用例' : run.status === 'running' ? '跑完后列出逐条结果' : '没有用例记录'
  return (
    <section aria-label="逐条用例结果" className="evals-surface" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <header className="evals-surface-head">
        <span className="evals-surface-head-title">逐条用例结果</span>
        <div style={{ display: 'flex', gap: 4 }}>
          <StudioEvalsFilterChip active={filter === 'all'} onClick={() => setFilter('all')}>全部 {cases.length}</StudioEvalsFilterChip>
          <StudioEvalsFilterChip active={filter === 'passed'} onClick={() => setFilter('passed')}><CheckIcon /> 通过 {passed}</StudioEvalsFilterChip>
          <StudioEvalsFilterChip active={filter === 'failed'} onClick={() => setFilter('failed')}><CloseIcon /> 未通过 {cases.length - passed}</StudioEvalsFilterChip>
        </div>
      </header>
      <div className="evals-list-scroll">
        <table className="evals-tbl evals-run-cases-tbl">
          <thead>
            <tr>
              <th aria-label="展开" style={{ width: 32 }} />
              <th style={{ width: 80 }}>用例 ID</th>
              <th style={{ width: 48 }}>轮次</th>
              <th>问题</th>
              <th style={{ width: 104 }}>结果</th>
              <th style={{ width: 200 }}>未通过的检查</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && <tr><td colSpan={STUDIO_EVAL_CASE_COLUMNS}><StudioEvalsEmpty title={emptyTitle} /></td></tr>}
            {visible.map(result => (
              <StudioEvalsCaseResultRow
                key={result.caseId}
                onToggle={() => setOpenCase(current => current === result.caseId ? null : result.caseId)}
                open={openCase === result.caseId}
                result={result}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
