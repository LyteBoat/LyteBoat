/**
 * An eval case as 转评测用例 edits it, before any drawing: a draft turned
 * into what a person edits (a text per request-context field, a text per
 * question with the target turn last, and one row per check on the target
 * turn), the rows turned back into the expectation a case file holds, when
 * the edit can be saved, and the case the save sends. The checks are those an
 * eval turn can make, named as the eval pages name them. It also says what
 * the drawer's two buttons allow while the model's drafts are awaited, what
 * a reading of those drafts settles, and what the drawer asks a person to
 * confirm when a save was refused for test values equal to the logged
 * request's.
 * @module @lyteboat/studio-web/client/studio-flywheel-case-draft
 */

import type { JsonValue, LyteboatTurnOutcomeKind } from '@lyteboat/contracts'
import type { FlywheelCaseDraft } from '@lyteboat/contracts/flywheel'
import type { StudioEvalExpect } from '@lyteboat/contracts/studio'
import type { StudioFlywheelCaseDraftAnswer, StudioFlywheelCaseWrite, StudioFlywheelCaseWriteAnswer } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_EVAL_OUTCOME_LABELS, studioEvalCheckLabel } from './studio-evals-check-copy.ts'

/** The checks a row can make, in the order the 类型 select lists them; the request count is two rows, its least and its most. */
export const STUDIO_FLYWHEEL_CASE_CHECK_KINDS = [
  'skill', 'tools.called', 'tools.not_called', 'cards.areas', 'cards.count', 'outcome',
  'text.includes', 'text.excludes', 'text.matches', 'model_requests.min', 'model_requests.max',
] as const

/** One of {@link STUDIO_FLYWHEEL_CASE_CHECK_KINDS}. */
export type StudioFlywheelCaseCheckKind = typeof STUDIO_FLYWHEEL_CASE_CHECK_KINDS[number]

/** One row of 检查项: a check and what it expects, as typed. */
export interface StudioFlywheelCaseCheck {
  /** Stable while the drawer is open; names the row, nothing else. */
  id: string
  kind: StudioFlywheelCaseCheckKind
  value: string
}

/** One issue's case as a person edits it. */
export interface StudioFlywheelCaseEdit {
  issueId: string
  /** The request-context fields the turn was asked with; each needs a test value. */
  contextKeys: readonly string[]
  /** What was typed per field. */
  context: Readonly<Record<string, string>>
  /** The questions; the last is the target turn. */
  turns: readonly string[]
  checks: readonly StudioFlywheelCaseCheck[]
}

/** What a 启用技能 row holds when the turn must end with no skill. */
export const STUDIO_FLYWHEEL_CASE_NO_SKILL = '（不选技能）'

/** The outcomes a 结局 row chooses from. */
export const STUDIO_FLYWHEEL_CASE_OUTCOMES = Object.keys(STUDIO_EVAL_OUTCOME_LABELS) as LyteboatTurnOutcomeKind[]

const NAME_SEPARATORS = /[、,，\n]/u

/** What a check is called in the 类型 select. */
export function studioFlywheelCaseCheckLabel(kind: StudioFlywheelCaseCheckKind): string {
  if (kind === 'model_requests.min') return `${studioEvalCheckLabel('model_requests')}（最少）`
  if (kind === 'model_requests.max') return `${studioEvalCheckLabel('model_requests')}（最多）`
  return studioEvalCheckLabel(kind)
}

/** What a row's 期望 field asks for. */
export function studioFlywheelCaseCheckPlaceholder(kind: StudioFlywheelCaseCheckKind): string {
  switch (kind) {
    case 'skill': return `技能名；不选技能写${STUDIO_FLYWHEEL_CASE_NO_SKILL}`
    case 'tools.called':
    case 'tools.not_called': return '工具名，多个用顿号隔开'
    case 'cards.areas': return '卡片区域，多个用顿号隔开'
    case 'cards.count':
    case 'model_requests.min':
    case 'model_requests.max': return '整数'
    case 'outcome': return ''
    case 'text.includes':
    case 'text.excludes': return '一段文字；多段各写一行检查项'
    case 'text.matches': return '正则表达式'
  }
}

function namesOf(value: string): string[] {
  return value.split(NAME_SEPARATORS).map(name => name.trim()).filter(name => name !== '')
}

function compiles(pattern: string): boolean {
  try {
    return new RegExp(pattern, 'u') instanceof RegExp
  } catch {
    // A pattern that does not compile throws a SyntaxError, which is the answer.
    return false
  }
}

/**
 * @param check - a row.
 * @returns why the row's value cannot be a check; null for a usable row and for a blank one, which makes no check.
 */
export function studioFlywheelCaseCheckProblem({ kind, value }: Pick<StudioFlywheelCaseCheck, 'kind' | 'value'>): string | null {
  const text = value.trim()
  if (text === '') return null
  switch (kind) {
    case 'cards.count':
    case 'model_requests.min':
    case 'model_requests.max': return /^\d+$/u.test(text) ? null : '写成整数'
    case 'outcome': return STUDIO_FLYWHEEL_CASE_OUTCOMES.some(outcome => outcome === text) ? null : '选一个结局'
    case 'text.matches': return compiles(text) ? null : '不是正则表达式'
    case 'skill':
    case 'tools.called':
    case 'tools.not_called':
    case 'cards.areas':
    case 'text.includes':
    case 'text.excludes': return null
  }
}

/** @returns the rows that show a draft's expectation: one per check, and one per phrase of the answer's text. */
export function studioFlywheelCaseChecksOf({ skill, tools, cards, outcome, text, model_requests: requests }: StudioEvalExpect): StudioFlywheelCaseCheck[] {
  const rows: [StudioFlywheelCaseCheckKind, string | undefined][] = [
    ['skill', skill === null ? STUDIO_FLYWHEEL_CASE_NO_SKILL : skill],
    ['tools.called', tools?.called?.join('、')],
    ['tools.not_called', tools?.not_called?.join('、')],
    ['cards.areas', cards?.areas?.join('、')],
    ['cards.count', cards?.count === undefined ? undefined : String(cards.count)],
    ['outcome', outcome],
    ...(text?.includes ?? []).map((phrase): [StudioFlywheelCaseCheckKind, string] => ['text.includes', phrase]),
    ...(text?.excludes ?? []).map((phrase): [StudioFlywheelCaseCheckKind, string] => ['text.excludes', phrase]),
    ['text.matches', text?.matches],
    ['model_requests.min', requests?.min === undefined ? undefined : String(requests.min)],
    ['model_requests.max', requests?.max === undefined ? undefined : String(requests.max)],
  ]
  return rows.flatMap(([kind, value]) => value === undefined ? [] : [{ kind, value }]).map((row, index) => ({ id: `draft:${String(index)}`, ...row }))
}

function mergedNames(held: readonly string[] | undefined, value: string): string[] {
  return [...new Set([...held ?? [], ...namesOf(value)])]
}

/** Whether a row's value is as good as none: nothing typed, or only separators where names go. */
function isBlankCheck({ kind, value }: Pick<StudioFlywheelCaseCheck, 'kind' | 'value'>): boolean {
  if (kind === 'tools.called' || kind === 'tools.not_called' || kind === 'cards.areas') return namesOf(value).length === 0
  return value.trim() === ''
}

/**
 * @param checks - the rows.
 * @returns the expectation they make. A blank row and a row whose value cannot be a check make none; rows of one list check add up, and of a single-valued check the last counts.
 */
export function studioFlywheelCaseExpectOf(checks: readonly Pick<StudioFlywheelCaseCheck, 'kind' | 'value'>[]): StudioEvalExpect {
  const expect: StudioEvalExpect = {}
  for (const check of checks) {
    const value = check.value.trim()
    if (isBlankCheck(check) || studioFlywheelCaseCheckProblem(check) !== null) continue
    switch (check.kind) {
      case 'skill': expect.skill = value === STUDIO_FLYWHEEL_CASE_NO_SKILL ? null : value; break
      case 'tools.called': expect.tools = { ...expect.tools, called: mergedNames(expect.tools?.called, value) }; break
      case 'tools.not_called': expect.tools = { ...expect.tools, not_called: mergedNames(expect.tools?.not_called, value) }; break
      case 'cards.areas': expect.cards = { ...expect.cards, areas: mergedNames(expect.cards?.areas, value) }; break
      case 'cards.count': expect.cards = { ...expect.cards, count: Number(value) }; break
      case 'outcome': {
        const outcome = STUDIO_FLYWHEEL_CASE_OUTCOMES.find(candidate => candidate === value)
        if (outcome !== undefined) expect.outcome = outcome
        break
      }
      case 'text.includes': expect.text = { ...expect.text, includes: [...expect.text?.includes ?? [], value] }; break
      case 'text.excludes': expect.text = { ...expect.text, excludes: [...expect.text?.excludes ?? [], value] }; break
      case 'text.matches': expect.text = { ...expect.text, matches: value }; break
      case 'model_requests.min': expect.model_requests = { ...expect.model_requests, min: Number(value) }; break
      case 'model_requests.max': expect.model_requests = { ...expect.model_requests, max: Number(value) }; break
    }
  }
  return expect
}

/**
 * @param typed - what a person typed for a request-context field.
 * @returns the value the case carries: what the text says as JSON when that is a number, a boolean, a list or an object; the text inside the quotes for a quoted string; else the text itself. Undefined for nothing typed, `null`, and an empty string, none of which is a test value.
 */
export function studioFlywheelCaseContextValue(typed: string): JsonValue | undefined {
  const text = typed.trim()
  if (text === '') return undefined
  let parsed: JsonValue
  try {
    parsed = JSON.parse(text) as JsonValue
  } catch {
    // Text that is not JSON is the value as it stands.
    return text
  }
  return parsed === null || parsed === '' ? undefined : parsed
}

/**
 * @param issueId - the issue the draft is of.
 * @param draft - the draft the Studio answered: the one read off the log, or the model's.
 * @param kept - the edit on screen when the model's draft replaces it; its context values stay, since no draft carries one.
 * @returns what the drawer edits.
 */
export function studioFlywheelCaseEditOf(issueId: string, draft: FlywheelCaseDraft, kept?: StudioFlywheelCaseEdit): StudioFlywheelCaseEdit {
  const turns = draft.turns.map(turn => turn.message)
  return {
    issueId,
    contextKeys: draft.contextKeys,
    context: Object.fromEntries(draft.contextKeys.map(key => [key, kept?.context[key] ?? ''])),
    turns: turns.length === 0 ? [''] : turns,
    checks: studioFlywheelCaseChecksOf(draft.expect),
  }
}

/** @returns the questions with a blank one added right before the target turn. */
export function withStudioFlywheelCaseTurnAdded(turns: readonly string[]): string[] {
  return [...turns.slice(0, -1), '', ...turns.slice(-1)]
}

/** What the textarea of the question at `index` is called: 前文 for an earlier one, 目标轮 for the last. */
export function studioFlywheelCaseTurnLabel(index: number, turnCount: number): string {
  return `第 ${String(index + 1)} 轮 · ${index === turnCount - 1 ? '目标轮' : '前文'}`
}

/**
 * @param edit - one issue's case as edited.
 * @returns whether it can be written: every request-context field has a test value, the target turn has a question, no row holds a value that cannot be a check, and at least one row makes a check.
 */
export function isStudioFlywheelCaseSavable({ contextKeys, context, turns, checks }: StudioFlywheelCaseEdit): boolean {
  return contextKeys.every(key => studioFlywheelCaseContextValue(context[key] ?? '') !== undefined)
    && (turns.at(-1) ?? '').trim() !== ''
    && checks.every(check => studioFlywheelCaseCheckProblem(check) === null)
    && Object.keys(studioFlywheelCaseExpectOf(checks)).length > 0
}

/**
 * @param edit - one issue's case as edited; savable, as {@link isStudioFlywheelCaseSavable} says.
 * @param acknowledgedContextPaths - the places of the context a person confirmed may hold the logged request's value.
 * @returns the case the save sends: the context values, the questions without the earlier ones left blank, the target turn last, its expectation, and the confirmed places when there are any.
 */
export function studioFlywheelCaseWriteOf({ issueId, contextKeys, context, turns, checks }: StudioFlywheelCaseEdit, acknowledgedContextPaths: readonly string[] = []): StudioFlywheelCaseWrite {
  const values = contextKeys.flatMap((key): [string, JsonValue][] => {
    const value = studioFlywheelCaseContextValue(context[key] ?? '')
    return value === undefined ? [] : [[key, value]]
  })
  const earlier = turns.slice(0, -1).filter(message => message.trim() !== '')
  return {
    issueId,
    context: Object.fromEntries(values),
    turns: [...earlier, turns.at(-1) ?? ''].map(message => ({ message })),
    expect: studioFlywheelCaseExpectOf(checks),
    ...acknowledgedContextPaths.length === 0 ? {} : { acknowledgedContextPaths: [...acknowledgedContextPaths] },
  }
}

/** What the drawer asks before it writes a case with values the logged request carried. */
interface StudioFlywheelCaseAcknowledgment {
  /** What the confirmation says: the fields, by issue when the drawer shows several. */
  message: string
  /** The places to send as confirmed, by issue. */
  paths: ReadonlyMap<string, readonly string[]>
}

/**
 * @param issueIds - the issues the drawer shows, in its order; an issue is called 问题 N by its place.
 * @param cases - what a save answered.
 * @returns the confirmation for the cases refused only because a test value equals the logged request's at the same place, or null when no case was refused for that.
 */
export function studioFlywheelCaseAcknowledgmentOf(issueIds: readonly string[], cases: StudioFlywheelCaseWriteAnswer['cases']): StudioFlywheelCaseAcknowledgment | null {
  const repeated = cases.flatMap(({ issueId, refusal }) => refusal?.code === 'logged_value' ? [{ issueId, paths: refusal.paths }] : [])
  if (repeated.length === 0) return null
  const fieldsText = (paths: readonly string[]): string => paths.map(path => path.startsWith('context.') ? path.slice('context.'.length) : path).join('、')
  const named = issueIds.length === 1
    ? repeated.map(({ paths }) => fieldsText(paths)).join('、')
    : repeated.map(({ issueId, paths }) => `问题 ${String(issueIds.indexOf(issueId) + 1)} 的 ${fieldsText(paths)}`).join('；')
  return {
    message: `这些字段填的是线上请求里的原值：${named}。确认它们不是真实客户的标识，再写入。`,
    paths: new Map(repeated.map(({ issueId, paths }) => [issueId, paths])),
  }
}

/**
 * @param edits - the cases on screen, as edited.
 * @param busy - a write is under way.
 * @param awaitedDrafts - how many model drafts the drawer waits for.
 * @returns what the drawer's buttons allow. Saving does not wait for a model's draft: the draft on screen is a case as it stands, and a draft may stay queued for as long as its job lives. Asking the model again waits for the drafts already asked for.
 */
export function studioFlywheelCaseDrawerActions(edits: readonly StudioFlywheelCaseEdit[], busy: boolean, awaitedDrafts: number): { save: boolean; generate: boolean } {
  const idle = !busy && edits.length > 0
  return { save: idle && edits.every(isStudioFlywheelCaseSavable), generate: idle && awaitedDrafts === 0 }
}

/** What a reading of the awaited model drafts settles. */
interface StudioFlywheelCaseDraftsRead {
  /** The model's drafts to put on screen. */
  ready: { issueId: string; draft: FlywheelCaseDraft }[]
  /** The issues whose draft the model did not write. */
  failed: string[]
  /** The issues whose draft is still on its way. */
  awaited: string[]
  /** The issues whose draft is queued with no scoring process to write it; the drawer stops waiting for them. */
  stranded: string[]
}

/**
 * @param awaited - the issues whose model draft the drawer waits for when the reading arrives; a save takes its issues out.
 * @param answers - what the Studio answered for each issue the reading asked about.
 * @param served - whether a scoring process serves the agent.
 * @returns what the reading settles. An answer for an issue the drawer no longer waits for is dropped, so a model's draft that arrives after a save replaces nothing.
 */
export function studioFlywheelCaseDraftsRead(
  awaited: ReadonlySet<string>,
  answers: readonly { issueId: string; answer: Pick<StudioFlywheelCaseDraftAnswer, 'draft' | 'model'> }[],
  served: boolean,
): StudioFlywheelCaseDraftsRead {
  const read: StudioFlywheelCaseDraftsRead = { ready: [], failed: [], awaited: [], stranded: [] }
  for (const { issueId, answer } of answers) {
    if (!awaited.has(issueId)) continue
    if (answer.model === 'ready') read.ready.push({ issueId, draft: answer.draft })
    else if (answer.model === 'queued') (served ? read.awaited : read.stranded).push(issueId)
    else read.failed.push(issueId)
  }
  return read
}
