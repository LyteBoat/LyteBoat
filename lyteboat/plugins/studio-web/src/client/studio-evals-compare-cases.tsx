/**
 * The per-case table of a comparison: each case's turns, first message, its
 * verdict in A and in B, the turn they diverged at, and how it moved, with a
 * chip for every way of moving that both runs share. A case opens into its
 * turns, A beside B, read from the two runs' results when it opens.
 * @module @lyteboat/studio-web/client/studio-evals-compare-cases
 */

import { useCallback, useMemo, useState } from 'react'
import type { StudioEvalCaseResult, StudioEvalCompareAnswer, StudioEvalCompareCase, StudioEvalCompareStatus, StudioEvalTurnResult } from '@lyteboat/contracts/studio'
import { studioApi } from './studio-api-client.ts'
import { useStudioCall } from './studio-call-state.ts'
import { StudioEvalsEmpty, StudioEvalsErrorCallout, StudioEvalsFilterChip } from './studio-evals-primitives.tsx'
import { StudioEvalsTurnBadge, StudioEvalsTurnFailPanel, StudioEvalsTurnTrace, StudioEvalsTurnUserEcho, StudioEvalsVerdictPill } from './studio-evals-turn-atoms.tsx'

type StudioEvalsCompareFilter = 'all' | StudioEvalCompareStatus

const STUDIO_EVAL_COMPARE_STATUS: Readonly<Record<StudioEvalCompareStatus, { label: string; pill: string }>> = {
  improved: { label: '↑ 改善', pill: 'evals-pill-ok' },
  regressed: { label: '↓ 退步', pill: 'evals-pill-err' },
  unchanged_pass: { label: '= 仍通过', pill: '' },
  unchanged_fail: { label: '= 仍未通过', pill: '' },
  only_a: { label: '只在 A', pill: '' },
  only_b: { label: '只在 B', pill: '' },
}
const STUDIO_EVAL_COMPARE_COLUMNS = 8

function studioEvalCompareChips({ cases, breakdown }: StudioEvalCompareAnswer): readonly (readonly [StudioEvalsCompareFilter, string])[] {
  return [
    ['all', `全部 ${String(cases.length)}`],
    ['regressed', `↓ 退步 ${String(breakdown.regressed)}`],
    ['improved', `↑ 改善 ${String(breakdown.improved)}`],
    ['unchanged_pass', `= 仍通过 ${String(breakdown.unchangedPass)}`],
    ['unchanged_fail', `= 仍未通过 ${String(breakdown.unchangedFail)}`],
  ]
}

function StudioEvalsCompareSide({ label, turn }: { label: string; turn: StudioEvalTurnResult | undefined }) {
  if (turn === undefined) {
    return (
      <div className="evals-compare-side-mini">
        <div className="evals-compare-side-head"><span className="evals-kicker">{label}</span></div>
        <span className="evals-muted" style={{ fontSize: 'var(--fs-sm)', fontStyle: 'italic' }}>本次运行没有这一轮</span>
      </div>
    )
  }
  return (
    <div className={`evals-compare-side-mini evals-compare-side-mini-${turn.pass ? 'pass' : 'fail'}`}>
      <div className="evals-compare-side-head">
        <span className="evals-kicker">{label}</span>
        <span className={`evals-pill ${turn.pass ? 'evals-pill-ok' : 'evals-pill-err'}`} style={{ fontSize: 'var(--fs-xs)' }}>{turn.pass ? '✓ 通过' : '✗ 未通过'}</span>
      </div>
      <StudioEvalsTurnUserEcho text={turn.message} />
      <StudioEvalsTurnTrace turn={turn} />
      <StudioEvalsTurnFailPanel turn={turn} />
    </div>
  )
}

/** Both runs' results of one case, and the ids that head its sides. */
interface StudioEvalsComparePair {
  aRunId: string
  bRunId: string
  aCase: StudioEvalCaseResult | undefined
  bCase: StudioEvalCaseResult | undefined
}

function StudioEvalsCompareTurns({ divergedAtTurn, pair }: { divergedAtTurn: number; pair: StudioEvalsComparePair }) {
  const { aRunId, bRunId, aCase, bCase } = pair
  const turnCount = Math.max(aCase?.turns.length ?? 0, bCase?.turns.length ?? 0)
  const multi = turnCount > 1
  return (
    <div className="evals-compare-turns">
      {Array.from({ length: turnCount }, (_, index) => {
        const turn = index + 1
        const diverged = divergedAtTurn === turn
        return (
          <div key={turn}>
            {multi && (
              <div className="evals-compare-turn-head">
                <span className={`evals-turn-badge-circle evals-turn-badge-${diverged ? 'fail' : 'idle'}`}>{turn}</span>
                <span style={{ fontWeight: 600, fontSize: 'var(--fs-base)' }}>第 {turn} 轮</span>
                {diverged && <span className="evals-diverged-at">分歧</span>}
              </div>
            )}
            <div className="evals-compare-pair">
              <StudioEvalsCompareSide label={`A · ${aRunId}`} turn={aCase?.turns[index]} />
              <StudioEvalsCompareSide label={`B · ${bRunId}`} turn={bCase?.turns[index]} />
            </div>
            {multi && turn < turnCount && <div aria-hidden="true" className="evals-turn-conn" />}
          </div>
        )
      })}
    </div>
  )
}

function StudioEvalsCompareDrawer({ row, read }: { row: StudioEvalCompareCase; read(caseId: string): Promise<StudioEvalsComparePair> }) {
  const { answer: pair, error } = useStudioCall(useCallback(() => read(row.caseId), [read, row.caseId]))
  if (error !== null) return <StudioEvalsErrorCallout label="载入失败" message={error} />
  if (pair === null) return <div className="evals-muted" style={{ fontSize: 'var(--fs-sm)', padding: 12 }}>载入中…</div>
  return <StudioEvalsCompareTurns divergedAtTurn={row.divergedAtTurn} pair={pair} />
}

function StudioEvalsCompareRow({ row, open, onToggle, read }: {
  row: StudioEvalCompareCase
  open: boolean
  onToggle(): void
  read(caseId: string): Promise<StudioEvalsComparePair>
}) {
  const { label, pill } = STUDIO_EVAL_COMPARE_STATUS[row.status]
  return (
    <>
      <tr aria-expanded={open} className="clickable" onClick={onToggle} style={open ? { background: row.status === 'regressed' ? 'var(--err-soft)' : 'var(--surface-2)' } : undefined}>
        <td style={{ textAlign: 'center' }}><span aria-hidden="true" className="evals-expand-arrow">{open ? '▼' : '▶'}</span></td>
        <td className="evals-tbl-cell-trunc" style={{ whiteSpace: 'nowrap' }}><span className="evals-mono-sm" title={row.caseId}>{row.caseId}</span></td>
        <td><StudioEvalsTurnBadge count={row.turnCount} /></td>
        <td>
          <div
            style={{ fontSize: 'var(--fs-base)', lineHeight: 1.35, maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            title={row.message}
          >
            {row.message === '' ? '（无输入）' : row.message}
          </div>
        </td>
        <td><StudioEvalsVerdictPill pass={row.aPass} passedTurns={row.aPassedTurns} turnCount={row.turnCount} /></td>
        <td><StudioEvalsVerdictPill pass={row.bPass} passedTurns={row.bPassedTurns} turnCount={row.turnCount} /></td>
        <td>
          {row.divergedAtTurn > 0
            ? <span className="evals-diverged-at">第 {row.divergedAtTurn} 轮</span>
            : <span className="evals-muted" style={{ fontSize: 'var(--fs-xs)' }}>—</span>}
        </td>
        <td><span className={`evals-pill ${pill}`} style={{ fontSize: 'var(--fs-xs)' }}>{label}</span></td>
      </tr>
      {open && (
        <tr>
          <td colSpan={STUDIO_EVAL_COMPARE_COLUMNS} style={{ padding: 0 }}>
            <div className="evals-case-drawer"><StudioEvalsCompareDrawer read={read} row={row} /></div>
          </td>
        </tr>
      )}
    </>
  )
}

/** The table's surface. */
export function StudioEvalsCompareCases({ answer }: { answer: StudioEvalCompareAnswer }) {
  const [filter, setFilter] = useState<StudioEvalsCompareFilter>('all')
  const [openCase, setOpenCase] = useState<string | null>(null)
  const aRunId = answer.a.runId
  const bRunId = answer.b.runId
  const visible = useMemo(() => answer.cases.filter(row => filter === 'all' || row.status === filter), [answer, filter])
  const read = useCallback(async (caseId: string): Promise<StudioEvalsComparePair> => {
    const [a, b] = await Promise.all([studioApi.evalRun(aRunId), studioApi.evalRun(bRunId)])
    const caseOf = (cases: readonly StudioEvalCaseResult[]) => cases.find(result => result.caseId === caseId)
    return { aRunId, bRunId, aCase: caseOf(a.cases), bCase: caseOf(b.cases) }
  }, [aRunId, bRunId])
  return (
    <section aria-label="逐条用例对比" className="evals-surface" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <header className="evals-surface-head">
        <span className="evals-surface-head-title">逐条用例对比</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {studioEvalCompareChips(answer).map(([item, label]) => (
            <StudioEvalsFilterChip active={filter === item} key={item} onClick={() => setFilter(item)}>{label}</StudioEvalsFilterChip>
          ))}
        </div>
      </header>
      <div className="evals-list-scroll">
        <table className="evals-tbl">
          <thead>
            <tr>
              <th aria-label="展开" style={{ width: 32 }} />
              <th style={{ width: 140 }}>用例 ID</th>
              <th style={{ width: 60 }}>轮次</th>
              <th>问题</th>
              <th style={{ width: 130 }} title={aRunId}>A</th>
              <th style={{ width: 130 }} title={bRunId}>B</th>
              <th style={{ width: 110, whiteSpace: 'nowrap' }}>分歧轮次</th>
              <th style={{ width: 110 }}>状态</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && <tr><td colSpan={STUDIO_EVAL_COMPARE_COLUMNS}><StudioEvalsEmpty title="没有匹配的用例" /></td></tr>}
            {visible.map(row => (
              <StudioEvalsCompareRow
                key={row.caseId}
                onToggle={() => setOpenCase(current => current === row.caseId ? null : row.caseId)}
                open={openCase === row.caseId}
                read={read}
                row={row}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
