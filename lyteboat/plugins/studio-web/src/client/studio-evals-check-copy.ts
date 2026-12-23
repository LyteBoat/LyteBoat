/**
 * The Chinese of an eval check: its name (`tools.called` is 「调用工具」, and a
 * multi-turn case's `T2/tools.called` is 「第 2 轮 调用工具」), what a case
 * expects of it, why it failed, and the checks two runs differ in. The check
 * ids are the case file's paths, as the eval runner names them; an id without
 * a name here is shown as it is.
 * @module @lyteboat/studio-web/client/studio-evals-check-copy
 */

import type { JsonValue, LyteboatTurnOutcomeKind } from '@lyteboat/contracts'
import type { StudioEvalCaseResult, StudioEvalCheck, StudioEvalCompareAnswer, StudioEvalExpect } from '@lyteboat/contracts/studio'

/** What a check looks at: the agent's behavior, its answer, or how the turn ended. */
export type StudioEvalsCheckGroup = 'behavior' | 'output' | 'flow'

/** One check a case turn makes. */
export interface StudioEvalsExpectRow {
  check: string
  /** What it expects, in words. */
  expected: string
}

const STUDIO_EVAL_CHECK_LABELS: Readonly<Record<string, string>> = {
  skill: '启用技能',
  'tools.called': '调用工具',
  'tools.not_called': '不调用工具',
  'cards.areas': '渲染卡片',
  'cards.count': '卡片数量',
  outcome: '这一轮的结局',
  'text.includes': '回答包含',
  'text.excludes': '回答不含',
  'text.matches': '回答匹配',
  model_requests: '模型请求次数',
}

/** How a turn ended, in the words the session timeline uses. */
export const STUDIO_EVAL_OUTCOME_LABELS: Readonly<Record<LyteboatTurnOutcomeKind, string>> = {
  completed: '正常结束',
  rejected: '准入拦截',
  tool_stopped: '工具结束',
  stopped_by_limit: '超出上限',
  aborted: '已取消',
  errored: '出错',
}

const STUDIO_EVAL_NOTE_VALUE_MAX = 200

/** 「第 2 轮 回答包含」; the id itself stays in the element's title. */
export function studioEvalCheckLabel(checkId: string): string {
  const [, turn, check] = /^T(\d+)\/(.+)$/u.exec(checkId) ?? [undefined, undefined, checkId]
  const name = check === undefined ? checkId : STUDIO_EVAL_CHECK_LABELS[check] ?? check
  return turn === undefined ? name : `第 ${turn} 轮 ${name}`
}

export function studioEvalCheckGroup(check: string): StudioEvalsCheckGroup {
  if (check === 'outcome') return 'flow'
  return check.startsWith('text.') || check.startsWith('cards.') ? 'output' : 'behavior'
}

function studioEvalNoteValue(value: JsonValue): string {
  const text = JSON.stringify(value)
  return text.length > STUDIO_EVAL_NOTE_VALUE_MAX ? `${text.slice(0, STUDIO_EVAL_NOTE_VALUE_MAX)}…` : text
}

/** Why a check failed: 「期望 …，实际 …」, a long value cut. */
export function studioEvalCheckNote({ expected, actual }: StudioEvalCheck): string {
  return `期望 ${studioEvalNoteValue(expected)}，实际 ${studioEvalNoteValue(actual)}`
}

function studioEvalListText(items: readonly string[]): string {
  return items.length === 0 ? '（无）' : items.join('、')
}

function studioEvalCountRange({ min, max }: { min?: number; max?: number }): string {
  const parts = [...min === undefined ? [] : [`最少 ${String(min)} 次`], ...max === undefined ? [] : [`最多 ${String(max)} 次`]]
  return parts.length === 0 ? '（任意）' : parts.join('，')
}

/** The checks a case turn makes, in the runner's order: one per expectation, as a run counts them. */
export function studioEvalExpectRows(expect: StudioEvalExpect): StudioEvalsExpectRow[] {
  const { skill, tools, cards, outcome, text, model_requests: requests } = expect
  const rows: [string, string | undefined][] = [
    ['skill', skill === null ? '（不选技能）' : skill],
    ['tools.called', tools?.called && studioEvalListText(tools.called)],
    ['tools.not_called', tools?.not_called && studioEvalListText(tools.not_called)],
    ['cards.areas', cards?.areas && studioEvalListText(cards.areas)],
    ['cards.count', cards?.count === undefined ? undefined : `${String(cards.count)} 张`],
    ['outcome', outcome && STUDIO_EVAL_OUTCOME_LABELS[outcome]],
    ['text.includes', text?.includes && studioEvalListText(text.includes)],
    ['text.excludes', text?.excludes && studioEvalListText(text.excludes)],
    ['text.matches', text?.matches],
    ['model_requests', requests && studioEvalCountRange(requests)],
  ]
  return rows.flatMap(([check, expected]) => expected === undefined ? [] : [{ check, expected }])
}

/** A check's id with its turn (`T2/tools.called`), which a case of one turn leaves out. */
function studioEvalCheckId(check: string, turn: number, turnCount: number): string {
  return turnCount > 1 ? `T${String(turn)}/${check}` : check
}

/** A case's failed checks, in turn order. */
export function studioEvalFailingChecks(result: StudioEvalCaseResult): string[] {
  return result.turns.flatMap(turn => turn.checks.filter(check => !check.pass).map(check => studioEvalCheckId(check.check, turn.turn, result.turns.length)))
}

/**
 * How many cases each check fails in on one side of a comparison and not on
 * the other, among the cases both runs have, most first.
 * @param side - `b` for the checks B newly fails, `a` for those B fixed.
 */
export function studioEvalCheckTally({ cases, changes }: Pick<StudioEvalCompareAnswer, 'cases' | 'changes'>, side: 'a' | 'b'): { checkId: string; count: number }[] {
  // A case only one run has says nothing about what the other fixed or broke.
  const turnCounts = new Map(cases.flatMap(row => row.status === 'only_a' || row.status === 'only_b' ? [] : [[row.caseId, row.turnCount]]))
  const counts = new Map<string, number>()
  for (const change of changes) {
    const turnCount = turnCounts.get(change.case)
    if (turnCount === undefined || (side === 'a' ? change.before : change.after) !== 'fail') continue
    const checkId = studioEvalCheckId(change.check, change.turn, turnCount)
    counts.set(checkId, (counts.get(checkId) ?? 0) + 1)
  }
  return [...counts].map(([checkId, count]) => ({ checkId, count })).sort((a, b) => b.count - a.count)
}
