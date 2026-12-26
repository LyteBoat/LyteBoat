/**
 * The dock's model, without React: the enterprise event stream read from its
 * SSE text and folded into one answer (its thinking steps, its text and cards
 * in the order they streamed, how the turn ended); the same answer read back
 * from a stored session's timeline; a turn's facts, among them the ontology
 * executions it left waiting for the user; and what the dock offers
 * from the agent's eval cases: request contexts and opening questions. Text
 * written before a tool call is work on the way to the answer: once text comes
 * after the call, the earlier text moves into the thinking steps as 「中间输出」.
 * Cards never move.
 * @module @lyteboat/studio-web/client/studio-chat-messages
 */

import type { ChatEnterpriseFrame, JsonValue, LyteboatTurnOutcomeKind } from '@lyteboat/contracts'
import type { OntologyPendingConfirmation } from '@lyteboat/contracts/ontology'
import type { StudioEvalCaseFile, StudioTimelineItem } from '@lyteboat/contracts/studio'

/** One step of the thinking card: model reasoning (no label), a tool the model called with its arguments, or earlier text. */
export interface StudioChatStep {
  kind: 'thinking' | 'tool' | 'text'
  label: string
  detail: string
}

/** One piece of an answer, in stream order. */
type StudioChatPart =
  | { kind: 'text'; text: string }
  | { kind: 'card'; payload: JsonValue }

/** One assistant answer as its frames build it. */
export interface StudioChatAnswer {
  steps: StudioChatStep[]
  parts: StudioChatPart[]
  /** A tool was called since the last text, so the next text starts the answer anew. */
  toolCalled: boolean
  state: 'running' | 'finished' | 'failed' | 'stopped'
  outcome?: LyteboatTurnOutcomeKind
  /** Why it failed: the `run_error` message, or what broke the stream. */
  error?: string
  sessionId?: string
  turn?: number
}

/** The label of text written before a tool call. */
const STUDIO_CHAT_PRIOR_TEXT_LABEL = '中间输出'

/** An answer before its first frame. */
export const STUDIO_CHAT_ANSWER_START: StudioChatAnswer = { steps: [], parts: [], toolCalled: false, state: 'running' }

function jsonText(value: JsonValue | undefined): string {
  if (value === undefined) return ''
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function isJsonObject(value: JsonValue | undefined): value is { [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function foldThinking(steps: StudioChatStep[], delta: string): StudioChatStep[] {
  const last = steps.at(-1)
  return last?.kind === 'thinking'
    ? [...steps.slice(0, -1), { ...last, detail: last.detail + delta }]
    : [...steps, { kind: 'thinking', label: '', detail: delta }]
}

function foldToolCall(answer: StudioChatAnswer, name: string, args: string): StudioChatAnswer {
  return { ...answer, steps: [...answer.steps, { kind: 'tool', label: name, detail: args }], toolCalled: true }
}

function foldReasoning(answer: StudioChatAnswer, uiData: JsonValue): StudioChatAnswer {
  if (!isJsonObject(uiData)) return answer
  const think = typeof uiData['think'] === 'string' ? uiData['think'] : ''
  const contents = Array.isArray(uiData['content']) ? uiData['content'] : []
  if (think === '') return answer
  return contents.reduce<StudioChatAnswer>((folded, content) => think === 'thinking'
    ? { ...folded, steps: foldThinking(folded.steps, jsonText(content)) }
    : foldToolCall(folded, think, jsonText(content)), answer)
}

function foldText(answer: StudioChatAnswer, delta: string): StudioChatAnswer {
  if (delta === '') return answer
  const priorText = answer.parts.flatMap(part => part.kind === 'text' ? [part.text] : []).join('\n\n')
  if (answer.toolCalled && priorText.trim() !== '') {
    return {
      ...answer,
      steps: [...answer.steps, { kind: 'text', label: STUDIO_CHAT_PRIOR_TEXT_LABEL, detail: priorText }],
      parts: [...answer.parts.filter(part => part.kind === 'card'), { kind: 'text', text: delta }],
      toolCalled: false,
    }
  }
  const last = answer.parts.at(-1)
  const parts: StudioChatPart[] = last?.kind === 'text'
    ? [...answer.parts.slice(0, -1), { kind: 'text', text: last.text + delta }]
    : [...answer.parts, { kind: 'text', text: delta }]
  return { ...answer, parts, toolCalled: false }
}

/**
 * Fold one frame into the answer.
 * @param answer - the answer so far; it is not changed.
 * @param frame - the next frame.
 * @returns the answer with the frame applied.
 */
export function foldStudioChatFrame(answer: StudioChatAnswer, frame: ChatEnterpriseFrame): StudioChatAnswer {
  const { data } = frame
  const known = { ...answer, sessionId: data.conversation_id, turn: data.turn }
  switch (frame.event) {
    case 'reasoning_message_content':
      return foldReasoning(known, data.ui_data)
    case 'text_message_content':
      if (data.ui_protocol === 'A2UI') return { ...known, parts: [...answer.parts, { kind: 'card', payload: data.ui_data }] }
      return foldText(known, jsonText(data.ui_data))
    case 'run_finished': {
      const outcome = data.extra?.['run_outcome']
      return { ...known, state: 'finished', ...typeof outcome === 'string' ? { outcome: outcome as LyteboatTurnOutcomeKind } : {} }
    }
    case 'run_error':
      return { ...known, state: 'failed', error: jsonText(data.ui_data) }
    case 'run_started':
    case 'reasoning_start':
    case 'reasoning_end':
    case 'text_message_start':
    case 'text_message_end':
      return known
  }
}

/**
 * Cut the frames out of a stream's text: blocks end with a blank line, and a
 * `: keep-alive` comment carries none.
 * @param buffer - the text read so far, after the last complete block.
 * @returns the frames, and the text of the block still incomplete.
 */
export function splitStudioChatStream(buffer: string): { frames: ChatEnterpriseFrame[]; rest: string } {
  const frames: ChatEnterpriseFrame[] = []
  let rest = buffer
  let end = rest.indexOf('\n\n')
  while (end >= 0) {
    const block = rest.slice(0, end)
    rest = rest.slice(end + 2)
    end = rest.indexOf('\n\n')
    const data = /^data: (.*)$/mu.exec(block)?.[1]
    if (data !== undefined) frames.push(JSON.parse(data) as ChatEnterpriseFrame)
  }
  return { frames, rest }
}

/** What the line under an answer says about its turn, read from the session. */
export interface StudioChatTurnFacts {
  /** The skill active last in the turn; absent when none was. */
  skill?: string
  outcome?: LyteboatTurnOutcomeKind
  /** From the human message to the turn's end. */
  durationMs?: number
  /** `provider/model` of the turn's last answer. */
  model?: string
  /** The ontology executions the turn left waiting for the user; absent when none. */
  pendingConfirmations?: OntologyPendingConfirmation[]
}

/**
 * One turn's facts from its session's timeline.
 * @param items - the session's timeline.
 * @param turn - the turn's number.
 */
export function studioChatTurnFacts(items: readonly StudioTimelineItem[], turn: number): StudioChatTurnFacts {
  const facts: StudioChatTurnFacts = {}
  let startedAt: number | undefined
  for (const item of items) {
    if (item.turn !== turn) continue
    if (item.kind === 'user' && startedAt === undefined) startedAt = item.time
    if (item.kind === 'skill') facts.skill = item.skill
    if (item.kind === 'assistant' && item.model !== undefined) facts.model = item.model
    if (item.kind === 'tool' && item.pendingConfirmation !== undefined) {
      const pending = item.pendingConfirmation
      const others = (facts.pendingConfirmations ?? []).filter(({ executionId }) => executionId !== pending.executionId)
      facts.pendingConfirmations = [...others, pending]
    }
    if (item.kind === 'turn-end') {
      facts.outcome = item.outcome
      if (startedAt !== undefined) facts.durationMs = item.time - startedAt
    }
  }
  return facts
}

/** One exchange of a conversation: the message, and the agent's answer. */
export interface StudioChatExchange {
  id: string
  question: string
  answer: StudioChatAnswer
  /** Read from the session once the turn ended. */
  facts?: StudioChatTurnFacts
}

/** Where the model placed a card, in the text as it wrote it (`@lyteboat/a2ui`, `turn-parts`). */
const STUDIO_CHAT_CARD_MARKER = /\[\[card:([^\]]{1,64})\]\]/gu

function foldTimelineItem(answer: StudioChatAnswer, item: StudioTimelineItem): StudioChatAnswer {
  switch (item.kind) {
    case 'assistant': {
      const thought = item.reasoning === undefined ? answer : { ...answer, steps: foldThinking(answer.steps, item.reasoning) }
      // An answer of its own, so a paragraph of its own when it follows another.
      const joins = !thought.toolCalled && thought.parts.at(-1)?.kind === 'text' && item.text !== ''
      const text = item.text.replace(STUDIO_CHAT_CARD_MARKER, '`卡片：$1`')
      return foldText(thought, joins ? `\n\n${text}` : text)
    }
    case 'tool':
      return foldToolCall(answer, item.name, jsonText(item.arguments))
    case 'turn-end':
      return { ...answer, outcome: item.outcome, state: item.outcome === 'errored' ? 'failed' : item.outcome === 'aborted' ? 'stopped' : 'finished' }
    default:
      return answer
  }
}

/**
 * A stored session as the conversation it was, one exchange per turn. The
 * timeline names a turn's cards but does not carry them, so a card's name
 * stands where the model placed it.
 * @param sessionId - the session.
 * @param items - its timeline.
 */
export function studioChatExchangesOf(sessionId: string, items: readonly StudioTimelineItem[]): StudioChatExchange[] {
  const exchanges = new Map<number, StudioChatExchange>()
  for (const item of items) {
    const exchange = exchanges.get(item.turn)
    if (exchange !== undefined) exchange.answer = foldTimelineItem(exchange.answer, item)
    else if (item.kind === 'user') {
      exchanges.set(item.turn, { id: `${sessionId}:${String(item.turn)}`, question: item.text, answer: { ...STUDIO_CHAT_ANSWER_START, state: 'finished', sessionId, turn: item.turn } })
    }
  }
  return [...exchanges].map(([turn, exchange]) => ({ ...exchange, facts: studioChatTurnFacts(items, turn) }))
}

/** A request context the dock offers, named for its picker. */
export interface StudioChatProfile {
  label: string
  context: { [key: string]: JsonValue }
}

/**
 * The distinct request contexts of an agent's eval cases, in case-file order;
 * a context of one field is named `field: value`, a larger one by its JSON.
 * @param files - the agent's case files.
 */
export function studioChatProfiles(files: readonly StudioEvalCaseFile[]): StudioChatProfile[] {
  const profiles = new Map<string, StudioChatProfile>()
  for (const evalCase of files.flatMap(file => file.cases)) {
    for (const context of [evalCase.context, ...evalCase.turns.map(turn => turn.context)]) {
      if (context === undefined || Object.keys(context).length === 0) continue
      const key = JSON.stringify(context)
      if (profiles.has(key)) continue
      const entries = Object.entries(context)
      const [field, value] = entries[0] ?? ['', '']
      profiles.set(key, { label: entries.length === 1 ? `${field}: ${jsonText(value)}` : key, context })
    }
  }
  return [...profiles.values()]
}

/** The most opening questions an empty conversation shows. */
const STUDIO_CHAT_QUESTION_LIMIT = 6

/**
 * The questions an empty conversation offers: the distinct first messages of
 * the agent's eval cases, those that try a skill no earlier one tries first.
 * @param files - the agent's case files.
 */
export function studioChatQuestions(files: readonly StudioEvalCaseFile[]): string[] {
  const skills = new Set<string>()
  const tryingSkills: string[] = []
  const others: string[] = []
  for (const turn of files.flatMap(file => file.cases).flatMap(evalCase => evalCase.turns.slice(0, 1))) {
    const { skill } = turn.expect
    if (typeof skill === 'string' && !skills.has(skill)) {
      skills.add(skill)
      tryingSkills.push(turn.message)
    } else others.push(turn.message)
  }
  return [...new Set([...tryingSkills, ...others])].slice(0, STUDIO_CHAT_QUESTION_LIMIT)
}

/** The request context the editor picked: a profile's index, none, or one typed as JSON; undefined before any pick. */
export type StudioChatContextChoice = number | 'none' | 'typed' | undefined

/**
 * The context a message goes out with.
 * @param choice - the pick; the first profile, when there is one, before any.
 * @param typed - the JSON typed by hand; blank sends none.
 * @param profiles - the offered contexts.
 * @returns the context, absent for none, or why the typed one cannot be sent.
 */
export function studioChatContextOf(choice: StudioChatContextChoice, typed: string, profiles: readonly StudioChatProfile[]): { context?: { [key: string]: JsonValue }; error?: string } {
  if (choice === 'none') return {}
  if (choice !== 'typed') {
    const context = profiles[choice ?? 0]?.context
    return context === undefined ? {} : { context }
  }
  if (typed.trim() === '') return {}
  let value: JsonValue
  try {
    value = JSON.parse(typed) as JsonValue
  } catch {
    // Not JSON: the parser's own message names a column, which says little about an input this short.
    return { error: '请求上下文不是合法的 JSON' }
  }
  return isJsonObject(value) ? { context: value } : { error: '请求上下文要是一个 JSON 对象' }
}
