/**
 * What the 飞轮 page's reviews, issues and case drawer tell the user when a
 * write is refused: by the refusal's code, by the reason a failed
 * precondition carries, and, for an eval case the Studio did not write or
 * draft, by the parts the refusal carries, or else by what its sentence
 * says. The API's own message is English; it is shown only for a refused
 * write the page has no words for, and never for a case, whose unknown
 * reason gets a general sentence.
 * @module @lyteboat/studio-web/client/studio-flywheel-refusal-copy
 */

import type { FlywheelConfirmState } from '@lyteboat/contracts/flywheel'
import type { StudioErrorCode } from '@lyteboat/contracts/studio'
import type { StudioFlywheelCaseRefusal, StudioFlywheelUnscorableReason } from '@lyteboat/contracts/studio-flywheel'
import { studioEvalCheckLabel } from './studio-evals-check-copy.ts'
import { STUDIO_FLYWHEEL_ISSUE_STATUSES } from './studio-flywheel-labels.ts'

/** The writes whose `conflict` the page has words for. */
type StudioFlywheelRefusedWrite = 'review' | 'recheck' | 'issues' | 'reviewCancel' | 'reviewDelete'

/** Why a call was refused, as `studioErrorCode` reads it. */
type StudioFlywheelRefusalCode = StudioErrorCode | 'unreachable' | undefined

/** What the page says when nothing would do the work and the refusal does not say why: no scoring process serves the agent. */
export const STUDIO_FLYWHEEL_UNSERVED_TEXT = '评分服务没有运行'

const PRECONDITION_TEXTS: Readonly<Record<StudioFlywheelUnscorableReason, string>> = {
  scoring_off: '打分已关闭',
  no_judge_model: '没有可用的评分模型',
  not_served: STUDIO_FLYWHEEL_UNSERVED_TEXT,
}

const CONFLICT_TEXTS: Readonly<Record<StudioFlywheelRefusedWrite, string>> = {
  review: '没有可评审的轮次：命中的轮次都已有人工结论',
  recheck: '没有可复检的轮次：修复之后还没有新对话，或问题的状态已经变了',
  issues: '选中的问题状态已经变了，刷新后再试',
  reviewCancel: '这次评审已经结束',
  reviewDelete: '评审还在运行，先取消再删除',
}

/**
 * @param reason - the reason a `precondition_failed` refusal carries, as `studioErrorReason` reads it.
 * @returns what stands in the way of the scoring: it is switched off, the agent has no model to judge with, or no scoring process serves the agent, which is also what an absent or unknown reason says.
 */
export function studioFlywheelPreconditionText(reason: string | undefined): string {
  return Object.entries(PRECONDITION_TEXTS).find(([known]) => known === reason)?.[1] ?? STUDIO_FLYWHEEL_UNSERVED_TEXT
}

/**
 * @param write - the write that was refused.
 * @param code - why, as `studioErrorCode` reads it.
 * @param message - the error's own message.
 * @param reason - the refusal's reason, as `studioErrorReason` reads it.
 * @returns what the alert says.
 */
export function studioFlywheelRefusalText(write: StudioFlywheelRefusedWrite, code: StudioFlywheelRefusalCode, message: string, reason?: string): string {
  if (code === 'precondition_failed') return studioFlywheelPreconditionText(reason)
  if (code === 'conflict') return CONFLICT_TEXTS[write]
  return message
}

/**
 * @param state - the decision a person sent about a review turn: confirming, rejecting, or taking either back.
 * @param code - why it was refused.
 * @param message - the error's own message.
 * @returns what the alert says. A `conflict` on rejecting or taking back means the issue went on since the page read it; on confirming, that the turn has no judgment.
 */
export function studioFlywheelDecisionRefusalText(state: FlywheelConfirmState, code: StudioFlywheelRefusalCode, message: string): string {
  if (code !== 'conflict') return message
  return state === 'confirmed' ? '这一轮还没有评审结论，不能确认' : '已转用例、已修复、已解决、已复发的问题不能驳回或撤销，页面已刷新'
}

const CASE_FORMAT_LABELS: Readonly<Record<string, string>> = { email: '邮箱', id_card: '身份证号', account_no: '账号', phone: '手机号' }
const CASE_REFUSAL_FALLBACK = '用例没有通过检查，改一下内容再试'

function namesOf(names: string): string[] {
  return names.split(/,\s*/u).map(name => name.trim()).filter(name => name !== '')
}

/** The formats a text matched, by the names the page has for the default ones; a format a deployment added keeps its configured name. */
function formatsText(formats: readonly string[]): string {
  return formats.map(format => CASE_FORMAT_LABELS[format] ?? `「${format}」`).join('、')
}

function statusText(status: string): string {
  const label = STUDIO_FLYWHEEL_ISSUE_STATUSES.find(entry => entry.status === status)?.label
  return label === undefined ? '别的状态' : `「${label}」`
}

/** A place of the request context as the drawer names it: its field, and the path inside the field's value. */
function contextPlaceText(path: string): string {
  return path.startsWith('context.') ? path.slice('context.'.length) : path
}

/**
 * Where in a case the Studio found something, as the drawer names the place:
 * a request-context field, one of its keys (`key`, counted from 1), or a
 * check by its row's name. A place that ends in a field's own name is
 * followed by a space, so the sentence can go on in Chinese.
 */
function fieldText(path: string, key?: number): string {
  if (key !== undefined) return `请求上下文 ${contextPlaceText(path)} 的第 ${String(key)} 个键`
  if (path.startsWith('context.')) return `请求上下文 ${contextPlaceText(path)} `
  if (path.startsWith('expect.')) return `检查项「${studioEvalCheckLabel(path.slice('expect.'.length).replace(/\[\d+\]$/u, ''))}」`
  return `${path} `
}

function redactableText(field: string, formats: readonly string[], key?: number): string {
  return `${fieldText(field, key)}里有像真实${formatsText(formats)}的内容，换掉再保存`
}

function loggedValueText(paths: readonly string[]): string {
  return `请求上下文 ${paths.map(contextPlaceText).join('、')} 填的是线上请求里的原值，换成自己写的测试值，或者写入时确认它不是真实客户的标识`
}

function unknownNameText(field: string, kind: 'skill' | 'tool'): string {
  return kind === 'skill' ? `${fieldText(field)}填的不是这个智能体的技能，核对一下名字` : `${fieldText(field)}里有这个智能体没有的工具，或者模型用不到它，核对一下名字`
}

function placeholderText(placeholder: string): string {
  return `检查项「${studioEvalCheckLabel('text.matches')}」里有脱敏占位符 ${placeholder}，它不是正则，去掉再保存`
}

/** The page's words for a refusal that carries its parts. */
function structuredCaseRefusalText(refusal: StudioFlywheelCaseRefusal): string {
  switch (refusal.code) {
    case 'context_missing': return `请求上下文还缺测试值：${refusal.keys.join('、')}`
    case 'context_unknown': return `这一轮的请求没有上下文字段 ${refusal.keys.join('、')}`
    case 'redactable': return redactableText(refusal.field, refusal.formats, refusal.key)
    case 'logged_value': return loggedValueText(refusal.paths)
    case 'unknown_name': return unknownNameText(refusal.field, refusal.kind)
    case 'placeholder_pattern': return placeholderText(refusal.placeholder)
  }
}

/** A place a sentence names: `key 2 of context.customer`, or a field's path. */
function sentencePlaceText(place: string): string {
  const key = /^key (\d+) of (context\..+)$/u.exec(place)
  return key === null ? fieldText(place) : fieldText(key[2] ?? '', Number(key[1]))
}

/** What the Studio's sentences about an eval case say, each with the page's words for it; the first that matches counts. They are read when a refusal carries no parts. */
const CASE_REFUSALS: readonly { pattern: RegExp; text(match: RegExpExecArray): string }[] = [
  { pattern: /^(.+?) looks like a real (.+?)(?:;|$)/u, text: match => `${sentencePlaceText(match[1] ?? '')}里有像真实${formatsText(namesOf(match[2] ?? ''))}的内容，换掉再保存` },
  { pattern: /^(.+?) (?:is the value|are the values) the logged request carried/u, text: match => loggedValueText(namesOf(match[1] ?? '')) },
  { pattern: /^(.+?) names no (skill|tool) the agent has/u, text: match => unknownNameText(match[1] ?? '', match[2] === 'skill' ? 'skill' : 'tool') },
  { pattern: /^the agent is not mounted/u, text: () => '智能体没有加载起来，核对不了用例里的技能名和工具名，先让它加载成功' },
  { pattern: /^expect\.text\.matches holds the placeholder (\S+?),/u, text: match => placeholderText(match[1] ?? '') },
  { pattern: /^the request context needs a test value for (.+)$/u, text: match => `请求上下文还缺测试值：${namesOf(match[1] ?? '').join('、')}` },
  { pattern: /^the turn's request carried no context key ([^;]+)/u, text: match => `这一轮的请求没有上下文字段 ${namesOf(match[1] ?? '').join('、')}` },
  { pattern: /already has the eval case (\S+?);/u, text: match => `这条问题已经有用例 ${match[1] ?? ''}，一条问题只转一次` },
  { pattern: /^issue \S+ is (\w+); an eval case is written from/u, text: match => `这条问题现在是${statusText(match[1] ?? '')}，只有已确认和已复发的问题能转用例` },
  { pattern: /no longer holds turn \d+/u, text: () => '会话日志里已经没有这一轮，转不了用例' },
  { pattern: /^the last turn needs at least one expectation/u, text: () => '目标轮至少要有一条检查项' },
  { pattern: /changed while its case was written/u, text: () => '写入时这条问题的状态变了，用例没有保留，刷新后再试' },
  { pattern: /^agent \S+ has no issue /u, text: () => '这条问题已经不存在' },
  {
    pattern: /^(\S+\.yml) exists already.*\bdelete (\S+) from the agent's directory/u,
    text: match => `用例文件 ${match[1] ?? ''} 已经存在，这条问题却没有关联它，是上次没写完留下的。确认没有人正在写，删掉智能体目录里的 ${match[2] ?? ''} 再试`,
  },
  { pattern: /^(\S+\.yml) exists already/u, text: match => `用例文件 ${match[1] ?? ''} 已经存在，不会覆盖` },
  { pattern: /leads out of the agent's directory/u, text: () => '智能体的 evals 目录指向了目录之外，不能写入' },
  { pattern: /^evals of the agent is a file/u, text: () => '智能体目录里的 evals 是文件，不是目录，写不进去' },
  { pattern: /^the Studio failed while writing this case/u, text: () => 'Studio 写这条用例时出错，用例没有保留，原因见 Studio 的日志' },
  { pattern: /is not a regular expression/u, text: () => `检查项「${studioEvalCheckLabel('text.matches')}」写的不是正则表达式` },
]

/**
 * @param message - why the Studio did not write or draft an issue's eval case, in its own sentence.
 * @param refusal - the refusal's parts, when the Studio gave them: the page's words are built from these, whatever a format or a context key is called.
 * @returns the same in the page's words; a general sentence for one the page does not know.
 */
export function studioFlywheelCaseRefusalText(message: string, refusal?: StudioFlywheelCaseRefusal): string {
  if (refusal !== undefined) return structuredCaseRefusalText(refusal)
  for (const { pattern, text } of CASE_REFUSALS) {
    const match = pattern.exec(message)
    if (match !== null) return text(match)
  }
  return CASE_REFUSAL_FALLBACK
}
