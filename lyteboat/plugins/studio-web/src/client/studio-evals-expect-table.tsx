/**
 * What a case's turn is checked for, one row per check: a mark of what the
 * check looks at, its name, and what it expects.
 * @module @lyteboat/studio-web/client/studio-evals-expect-table
 */

import { studioEvalCheckGroup, studioEvalCheckLabel, type StudioEvalsCheckGroup, type StudioEvalsExpectRow } from './studio-evals-check-copy.ts'

const STUDIO_EVAL_GROUP_LABELS: Readonly<Record<StudioEvalsCheckGroup, string>> = {
  behavior: '行为：工具和技能调用',
  output: '输出：回答文字和卡片',
  flow: '流程：这一轮怎么结束',
}

function StudioEvalsGroupGlyph({ group }: { group: StudioEvalsCheckGroup }) {
  if (group === 'behavior') {
    return <svg aria-hidden="true" fill="currentColor" height="12" viewBox="0 0 24 24" width="12"><path d="M13 2 4 14h6l-1 8 11-14h-7z" /></svg>
  }
  if (group === 'flow') {
    return (
      <svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="12">
        <circle cx="6" cy="6" r="2.5" />
        <circle cx="18" cy="6" r="2.5" />
        <circle cx="18" cy="18" r="2.5" />
        <path d="M8.5 6H15.5" />
        <path d="M18 8.5V15.5" />
      </svg>
    )
  }
  return <svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="12"><path d="M4 5h16v11h-9l-4 4v-4H4z" /></svg>
}

/** The table of one turn's checks. */
export function StudioEvalsExpectTable({ rows }: { rows: readonly StudioEvalsExpectRow[] }) {
  return (
    <article className="evals-surface evals-exp-surface">
      <div className="evals-exp-scroll">
        <table className="evals-tbl">
          <thead>
            <tr>
              <th style={{ width: 150 }}>类型</th>
              <th>期望</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ check, expected }) => {
              const group = studioEvalCheckGroup(check)
              return (
                <tr key={check}>
                  <td>
                    <div className="evals-kind-cell">
                      <span className={`evals-group-badge evals-group-${group}`} title={STUDIO_EVAL_GROUP_LABELS[group]}><StudioEvalsGroupGlyph group={group} /></span>
                      <span title={check}>{studioEvalCheckLabel(check)}</span>
                    </div>
                  </td>
                  <td className="evals-assert-cell"><span className="evals-mono-sm" title={expected}>{expected}</span></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </article>
  )
}
