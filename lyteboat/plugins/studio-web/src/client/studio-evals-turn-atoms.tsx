/**
 * The pieces the workbench, a run's drawer, and a comparison draw a turn
 * with: the badge of a multi-turn case, a case's verdict, the card's gutter, the user's
 * message, what the agent did, why the turn failed, and a request context as
 * tags.
 * @module @lyteboat/studio-web/client/studio-evals-turn-atoms
 */

import type { JsonValue } from '@lyteboat/contracts'
import type { StudioEvalTurnResult } from '@lyteboat/contracts/studio'
import { studioEvalCheckLabel, studioEvalCheckNote } from './studio-evals-check-copy.ts'
import { CheckIcon, CloseIcon } from './studio-icons.tsx'

/** The badge of a case's turns; `—` for a case of one. */
export function StudioEvalsTurnBadge({ count }: { count: number }) {
  if (count <= 1) return <span className="evals-muted">—</span>
  return (
    <span className="evals-turn-badge" title={`${String(count)} 轮`}>
      {count}<span aria-hidden="true" className="evals-turn-stack" />
    </span>
  )
}

/** A case's verdict in a run, with the turns that passed when there are several; `—` for a run without the case. */
export function StudioEvalsVerdictPill({ pass, passedTurns, turnCount }: { pass: boolean | null; passedTurns: number; turnCount: number }) {
  if (pass === null) return <span className="evals-muted">—</span>
  const turns = turnCount > 1 ? ` · ${String(passedTurns)}/${String(turnCount)}` : ''
  return pass
    ? <span className="evals-pill evals-pill-ok"><CheckIcon /> 通过{turns}</span>
    : <span className="evals-pill evals-pill-err"><CloseIcon /> 未通过{turns}</span>
}

/** The card's left column: the turn's number and its verdict. */
export function StudioEvalsTurnGutter({ state, turn }: { state: 'pass' | 'fail' | 'idle'; turn: number }) {
  return (
    <div className="evals-turn-gutter">
      <div className="evals-turn-gutter-num">{String(turn).padStart(2, '0')}</div>
      {state === 'pass' && <div className="evals-turn-gutter-mid">✓</div>}
      {state === 'fail' && <div className="evals-turn-gutter-mid">✗</div>}
      <div className="evals-turn-gutter-foot">轮</div>
    </div>
  )
}

/** The user's message, read only. */
export function StudioEvalsTurnUserEcho({ text }: { text: string }) {
  return <div className="evals-turn-user">{text === '' ? <span className="evals-muted">（无输入）</span> : text}</div>
}

/** The tools a turn called, in order, and its answer; nothing for a turn that did neither. */
export function StudioEvalsTurnTrace({ turn }: { turn: StudioEvalTurnResult }) {
  const { tools, text } = turn.observed
  if (tools.length === 0 && text === '') return null
  return (
    <div className="evals-turn-assistant-body">
      {tools.map((tool, index) => (
        <div className="evals-tool-call" key={`${String(index)}-${tool}`}>
          <span className="evals-tool-call-label">{tool}</span>
          <span />
        </div>
      ))}
      {text !== '' && <div className="evals-assistant-text">{text}</div>}
    </div>
  )
}

/** The checks a turn failed, each with what it expected and what it got; nothing when none did. */
export function StudioEvalsTurnFailPanel({ turn }: { turn: StudioEvalTurnResult }) {
  const failures = turn.checks.filter(check => !check.pass)
  if (failures.length === 0) return null
  return (
    <div className="evals-turn-section">
      <div className="evals-turn-section-head">
        <span className="evals-kicker" style={{ color: 'var(--err)' }}>
          本轮未通过的原因
          <span className="evals-kicker-meta" style={{ color: 'var(--err)' }}>{' '}· {failures.length} 项检查</span>
        </span>
      </div>
      <div className="evals-turn-fail-panel">
        {failures.map((failure, index) => (
          <div className="evals-turn-fail-row" key={`${String(index)}-${failure.check}`}>
            <span aria-hidden="true" className="evals-turn-fail-tree">└─</span>
            <div className="evals-turn-fail-content">
              <div className="evals-turn-fail-rule" title={failure.check}>{studioEvalCheckLabel(failure.check)}</div>
              <div className="evals-turn-fail-note">{studioEvalCheckNote(failure)}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** A request context as `key：value` tags. */
export function StudioEvalsContextTags({ context }: { context: { [key: string]: JsonValue } }) {
  return Object.entries(context).map(([key, value]) => <span className="evals-tag" key={key}>{key}：{typeof value === 'string' ? value : JSON.stringify(value)}</span>)
}
