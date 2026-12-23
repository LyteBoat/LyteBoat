/**
 * Two runs side by side at `/evals/:agentId/compare?a=&b=`, reached by checking
 * two runs in the list; A is the baseline, and A ⇄ B swaps the sides. The bar
 * shows A's pass rate → B's, the change in points, and how many cases moved
 * which way; under it, the per-case table, both runs' figures, and the checks B
 * newly fails and those it fixed.
 * @module @lyteboat/studio-web/client/studio-evals-compare-page
 */

import { useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { StudioEvalCompareAnswer, StudioEvalRun } from '@lyteboat/contracts/studio'
import { studioApi } from './studio-api-client.ts'
import { useStudioCall } from './studio-call-state.ts'
import { useStudioEvalsAgent } from './studio-evals-agent-scope.tsx'
import { studioEvalCheckLabel, studioEvalCheckTally } from './studio-evals-check-copy.ts'
import { StudioEvalsCompareCases } from './studio-evals-compare-cases.tsx'
import { studioEvalPassRate } from './studio-evals-format.ts'
import { StudioEvalsConfigRow, StudioEvalsCrumbs, StudioEvalsEmpty } from './studio-evals-primitives.tsx'

const STUDIO_EVAL_CONFIG_VALUE_MAX = 28

/** `87.5`, without the sign; 0 for a run without results, which the comparison refuses anyway. */
function studioEvalPercent(run: StudioEvalRun): number {
  return (studioEvalPassRate(run) ?? 0) * 100
}

function studioEvalCutValue(value: string): string {
  return value.length > STUDIO_EVAL_CONFIG_VALUE_MAX ? `${value.slice(0, STUDIO_EVAL_CONFIG_VALUE_MAX)}…` : value
}

function StudioEvalsCompareHero({ answer }: { answer: StudioEvalCompareAnswer }) {
  const { a, b, breakdown } = answer
  const delta = studioEvalPercent(b) - studioEvalPercent(a)
  const tone = delta > 0 ? 'up' : delta < 0 ? 'down' : ''
  return (
    <section aria-label="对比汇总" className="evals-surface evals-run-hero">
      <div className="evals-run-hero-score">
        <span className="evals-run-hero-score-num">{studioEvalPercent(a).toFixed(1)}%</span>
        <span className="evals-run-hero-score-arrow">→</span>
        <span className={`evals-run-hero-score-cand ${tone}`}>{studioEvalPercent(b).toFixed(1)}%</span>
      </div>
      <div className={`evals-mono-sm ${tone === 'up' ? 'evals-event-pass' : tone === 'down' ? 'evals-event-fail' : ''}`}>{delta > 0 ? '+' : ''}{delta.toFixed(1)} 个百分点</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        <span className="evals-pill evals-pill-ok" style={{ fontSize: 'var(--fs-xs)' }}>↑ {breakdown.improved}</span>
        <span className="evals-pill evals-pill-err" style={{ fontSize: 'var(--fs-xs)' }}>↓ {breakdown.regressed}</span>
        <span className="evals-pill" style={{ fontSize: 'var(--fs-xs)' }}>= 仍通过 {breakdown.unchangedPass}</span>
        <span className="evals-pill" style={{ fontSize: 'var(--fs-xs)' }}>= 仍未通过 {breakdown.unchangedFail}</span>
      </div>
      <div className="evals-run-hero-spacer" />
    </section>
  )
}

function StudioEvalsCompareSideRows({ side, run }: { side: 'A' | 'B'; run: StudioEvalRun }) {
  const passed = `${String(run.cases.passed)}/${String(run.cases.total ?? run.cases.done)} (${studioEvalPercent(run).toFixed(1)}%)`
  return (
    <>
      <StudioEvalsConfigRow mono name={`${side} · 运行`} title={run.runId}>{studioEvalCutValue(run.runId)}</StudioEvalsConfigRow>
      {run.from !== undefined && <StudioEvalsConfigRow mono name={`${side} · 重放来源`} title={run.from}>{studioEvalCutValue(run.from)}</StudioEvalsConfigRow>}
      <StudioEvalsConfigRow name={`${side} · 通过`} title={passed}>{passed}</StudioEvalsConfigRow>
    </>
  )
}

function StudioEvalsCheckTallyCard({ title, pill, tally }: { title: string; pill: string; tally: readonly { checkId: string; count: number }[] }) {
  return (
    <article className="evals-surface">
      <header className="evals-surface-head"><span className="evals-surface-head-title">{title}</span></header>
      <div style={{ padding: 12 }}>
        {tally.length === 0
          ? <span className="evals-muted" style={{ fontSize: 'var(--fs-sm)' }}>无</span>
          : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {tally.map(({ checkId, count }) => (
                <div key={checkId} style={{ display: 'flex', fontSize: 'var(--fs-sm)', justifyContent: 'space-between' }}>
                  <span title={checkId}>{studioEvalCheckLabel(checkId)}</span>
                  <span className={`evals-pill ${pill}`} style={{ fontSize: 'var(--fs-xs)' }}>×{count}</span>
                </div>
              ))}
            </div>
          )}
      </div>
    </article>
  )
}

function StudioEvalsCompareInspector({ answer }: { answer: StudioEvalCompareAnswer }) {
  return (
    <aside aria-label="检查差异汇总" className="evals-inspector">
      <article className="evals-surface">
        <header className="evals-surface-head"><span className="evals-surface-head-title">对比双方</span></header>
        <div className="evals-config-rows">
          <StudioEvalsCompareSideRows run={answer.a} side="A" />
          <StudioEvalsCompareSideRows run={answer.b} side="B" />
        </div>
      </article>
      <StudioEvalsCheckTallyCard pill="evals-pill-err" tally={studioEvalCheckTally(answer, 'b')} title="↓ B 新增未通过" />
      <StudioEvalsCheckTallyCard pill="evals-pill-ok" tally={studioEvalCheckTally(answer, 'a')} title="↑ B 修好的" />
    </aside>
  )
}

function StudioEvalsCompareFailed({ error }: { error: string }) {
  const { agentId } = useStudioEvalsAgent()
  const navigate = useNavigate()
  return (
    <div className="evals-page">
      <StudioEvalsEmpty detail={error} title="载入失败">
        <button className="btn btn-sm" onClick={() => void navigate(`/evals/${agentId}/runs`)} type="button">返回运行记录</button>
      </StudioEvalsEmpty>
    </div>
  )
}

function StudioEvalsCompareView({ a, b, onSwap }: { a: string; b: string; onSwap(): void }) {
  const { agentId } = useStudioEvalsAgent()
  const navigate = useNavigate()
  const { answer, error } = useStudioCall(useCallback(() => studioApi.compareEvalRuns(a, b), [a, b]))

  if (error !== null) return <StudioEvalsCompareFailed error={error} />
  if (answer === null) return <div className="evals-page"><StudioEvalsEmpty title="载入中…" /></div>
  return (
    <div className="evals-page">
      <div className="evals-detail-head">
        <StudioEvalsCrumbs items={[{ label: '← 运行记录', onClick: () => void navigate(`/evals/${agentId}/runs`) }, { label: `对比 ${answer.a.runId} 和 ${answer.b.runId}` }]} />
        <div className="evals-detail-title-row">
          <div className="evals-detail-title-copy">
            <h1>
              {answer.a.runId}
              <span style={{ color: 'var(--ink-subtle)', fontWeight: 400, margin: '0 8px' }}>对比</span>
              {answer.b.runId}
            </h1>
          </div>
          <div className="evals-detail-actions">
            <button className="btn btn-sm" onClick={onSwap} title="交换 A、B 两侧" type="button">A ⇄ B</button>
          </div>
        </div>
      </div>
      <div className="evals-run-body">
        <StudioEvalsCompareHero answer={answer} />
        <div className="evals-run-grid">
          <StudioEvalsCompareCases answer={answer} />
          <StudioEvalsCompareInspector answer={answer} />
        </div>
      </div>
    </div>
  )
}

/** The page at `/evals/:agentId/compare`. */
export function StudioEvalsComparePage() {
  const [search, setSearch] = useSearchParams()
  const a = search.get('a') ?? ''
  const b = search.get('b') ?? ''
  if (a === '' || b === '') return <StudioEvalsCompareFailed error="对比需要同时给出 ?a=<runId> 和 ?b=<runId>" />
  return <StudioEvalsCompareView a={a} b={b} key={`${a}\n${b}`} onSwap={() => setSearch({ a: b, b: a }, { replace: true })} />
}
