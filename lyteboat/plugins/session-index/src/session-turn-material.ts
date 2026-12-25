/**
 * What a judge reads of one ended turn, taken from a stored session: the
 * turn's entries as the session's timeline has them (human messages, answers
 * with text, tool calls with their whole result), so a `seq` a judge cites is
 * the entry's on the timeline; each change of the active skill, by the rule of
 * the `lyteboatActiveSkill` projection (a skill-invocation message, or a
 * `skill` tool call that succeeded), at the event that made it; and each card
 * the turn showed, at the event it rides on (`tool/result.meta.lyteboat.cards`,
 * or an admission reply's `source.lyteboatRequest.intake.cards` on the human
 * message), with the text a person reads on it. A card the log holds is listed
 * only when the turn showed it, by the rule `@lyteboat/a2ui` lays a turn out
 * with: an `immediate` card always; any other where a later answer of the turn
 * wrote its area's marker; and a `deferred` card no answer placed when the
 * turn's `turn/end` reason is `completed`. A turn's events are those from its
 * `turn/start` through its `turn/end`. Nothing is cut to a length.
 * @module @lyteboat/session-index/session-turn-material
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-skill'
import { LYTEBOAT_CARD_MARKER_SOURCE, lyteboatRequestSchema, lyteboatResultMetaSchema, type LyteboatRequest, type LyteboatResultCard, type LyteboatTurnOutcome } from '@lyteboat/contracts'
import type { FlywheelTurnExchange, FlywheelTurnItem, FlywheelTurnMaterial, FlywheelTurnRef } from '@lyteboat/contracts/flywheel'
import type { StudioTimelineItem } from '@lyteboat/contracts/studio'
import { cardVisibleTextOf } from './card-visible-text.ts'
import { SKILL_LOAD_TOOL } from './session-turn-status.ts'

/** One stored session as its turn material is read from it. */
interface SessionTurnLog {
  /** Its events from seq 0. */
  events: readonly SessionEvent[]
  /** Its turns as `turnOutcome.fold` folds the same events. */
  outcomes: readonly LyteboatTurnOutcome[]
  /** Its timeline as `foldSession` folds the same events. */
  timeline: readonly StudioTimelineItem[]
}

type SessionSkillChange = { seq: number; skill: string }
type SessionCardItem = Extract<FlywheelTurnItem, { kind: 'card' }>
type SessionAnswerItem = Extract<FlywheelTurnItem, { kind: 'assistant' }>

const ANSWER_CARD_MARKER = new RegExp(LYTEBOAT_CARD_MARKER_SOURCE, 'gu')

/**
 * Whether a turn showed a card it prepared.
 * @param card - the card.
 * @param preparedAtSeq - the seq of the event the card rides on.
 * @param answers - the turn's answers with text.
 * @param turnCompleted - whether the turn's `turn/end` reason is `completed`.
 */
function isCardShownInTurn(card: LyteboatResultCard, preparedAtSeq: number, answers: readonly SessionAnswerItem[], turnCompleted: boolean): boolean {
  if (card.emission === 'immediate') return true
  // A marker places only the cards prepared before it is written.
  const isPlaced = answers.some(answer => answer.seq > preparedAtSeq && Array.from(answer.text.matchAll(ANSWER_CARD_MARKER), marker => marker[1]).includes(card.area))
  return isPlaced || (card.emission === 'deferred' && turnCompleted)
}

/** The cards one event carries, each with what it rides on; an envelope that fails its schema carries none, as its owner refuses it. */
function cardsOfEvent(event: SessionEvent): { callId: string; cards: readonly LyteboatResultCard[] } | undefined {
  if (event.type === 'tool/result' && event.surfaceOp === 'append') {
    const { meta } = event.data
    const carried = typeof meta === 'object' && meta !== null && !Array.isArray(meta) ? meta['lyteboat'] : undefined
    const parsed = lyteboatResultMetaSchema.safeParse(carried ?? {})
    return parsed.success ? { callId: event.data.message.toolCallId, cards: parsed.data.cards ?? [] } : undefined
  }
  if (event.type !== 'user/message' || event.surfaceOp !== 'append' || event.data.source.kind !== 'user') return undefined
  // The stored log is a file: `lyteboatRequest` rides the source only when the caller recorded a request.
  const parsed = lyteboatRequestSchema.safeParse((event.data.source as { lyteboatRequest?: unknown }).lyteboatRequest)
  return parsed.success ? { callId: event.data.id, cards: parsed.data.intake?.cards ?? [] } : undefined
}

/** Every change of the session's active skill, in log order. */
function skillChangesOf({ events, timeline }: SessionTurnLog): SessionSkillChange[] {
  const loadedByCall = new Map<string, string>()
  for (const entry of timeline) {
    if (entry.kind !== 'tool' || entry.name !== SKILL_LOAD_TOOL || entry.isError || entry.result === undefined) continue
    const { arguments: loadArguments } = entry
    const name = typeof loadArguments === 'object' && loadArguments !== null && !Array.isArray(loadArguments) ? loadArguments['name'] : undefined
    if (typeof name === 'string') loadedByCall.set(entry.callId, name)
  }
  const changes: SessionSkillChange[] = []
  for (const event of events) {
    if (event.surfaceOp !== 'append') continue
    const skill = event.type === 'tool/result' ? loadedByCall.get(event.data.message.toolCallId)
      : event.type === 'user/message' && event.data.source.kind === 'skill-invocation' ? event.data.source.name : undefined
    if (skill !== undefined && skill !== changes.at(-1)?.skill) changes.push({ seq: event.seq, skill })
  }
  return changes
}

/** One turn's items in log order; at one event, the entry before what it carries. */
function turnItemsOf(log: SessionTurnLog, skillChanges: readonly SessionSkillChange[], turn: LyteboatTurnOutcome): FlywheelTurnItem[] {
  const { fromSeq, toSeq = Number.POSITIVE_INFINITY } = turn
  const isInTurn = ({ seq }: { seq: number }): boolean => seq >= fromSeq && seq <= toSeq
  const errorCodes = new Map(turn.tools.map(tool => [tool.callId, tool.errorCode]))
  const items: FlywheelTurnItem[] = []
  for (const entry of log.timeline.filter(isInTurn)) {
    if (entry.kind === 'user') items.push({ kind: 'user', seq: entry.seq, text: entry.text })
    else if (entry.kind === 'assistant' && entry.text !== '') items.push({ kind: 'assistant', seq: entry.seq, text: entry.text, byAdmission: entry.answeredByAdmission })
    else if (entry.kind === 'tool') {
      const errorCode = errorCodes.get(entry.callId)
      items.push({
        kind: 'tool', seq: entry.seq, callId: entry.callId, name: entry.name, arguments: entry.arguments,
        ...entry.result === undefined ? {} : { result: entry.result },
        isError: entry.isError,
        ...errorCode === undefined ? {} : { errorCode },
      })
    }
  }
  for (const change of skillChanges.filter(isInTurn)) items.push({ kind: 'skill', ...change })
  const answers = items.filter((item): item is SessionAnswerItem => item.kind === 'assistant')
  // A `turn/end` reason `completed` folds to one of these two kinds (`LYTEBOAT_TURN_OUTCOME_KIND_OF_REASON`).
  const turnCompleted = turn.kind === 'completed' || turn.kind === 'rejected'
  for (const event of log.events.filter(isInTurn)) {
    const carried = cardsOfEvent(event)
    const shownCards = (carried?.cards ?? []).filter(card => isCardShownInTurn(card, event.seq, answers, turnCompleted))
    for (const card of shownCards) items.push({ kind: 'card', seq: event.seq, callId: carried?.callId ?? '', area: card.area, text: cardVisibleTextOf(card.payload) })
  }
  return items.sort((a, b) => a.seq - b.seq)
}

function lastAnswerOf(items: readonly FlywheelTurnItem[]): string {
  const answer = items.findLast(item => item.kind === 'assistant')
  return answer?.kind === 'assistant' ? answer.text : ''
}

/** One turn as an exchange: its first human message, and its last answer with its cards' text; none for a turn no human message opened. */
function exchangeOf(turn: number, items: readonly FlywheelTurnItem[]): FlywheelTurnExchange | undefined {
  const question = items.find(item => item.kind === 'user')
  if (question?.kind !== 'user') return undefined
  const cardTexts = items.filter((item): item is SessionCardItem => item.kind === 'card').map(card => card.text)
  return { turn, question: question.text, answer: [lastAnswerOf(items), ...cardTexts].filter(text => text !== '').join('\n') }
}

/** The request the turn's human message carries, from the timeline entry of that message. */
function loggedRequestOf(timeline: readonly StudioTimelineItem[], questionSeq: number | undefined): LyteboatRequest | undefined {
  const entry = timeline.find(candidate => candidate.kind === 'user' && candidate.seq === questionSeq)
  return entry?.kind === 'user' ? entry.request : undefined
}

/**
 * The material of one ended turn of a stored session.
 * @param ref - the turn; its `turn` is dsh's turn number.
 * @param around - how many earlier exchanges to include, and whether to include the next human message.
 * @param log - the session's events, turns, and timeline.
 * @returns undefined when the session has no such turn, the turn has not ended, or it is imported history.
 */
export function sessionTurnMaterialOf(ref: FlywheelTurnRef, around: { prior: number; nextQuestion: boolean }, log: SessionTurnLog): FlywheelTurnMaterial | undefined {
  const position = log.outcomes.findLastIndex(candidate => candidate.turn === ref.turn)
  const turn = log.outcomes[position]
  if (turn === undefined || turn.imported || turn.toSeq === undefined || turn.endedAt === undefined || turn.kind === undefined) return undefined
  const { toSeq, endedAt, kind } = turn
  const skillChanges = skillChangesOf(log)
  const items = turnItemsOf(log, skillChanges, turn)
  const question = items.find(item => item.kind === 'user')
  const request = loggedRequestOf(log.timeline, question?.seq)
  const prior: FlywheelTurnExchange[] = []
  for (const earlier of log.outcomes.slice(0, position).reverse()) {
    if (prior.length >= around.prior) break
    const exchange = exchangeOf(earlier.turn, turnItemsOf(log, skillChanges, earlier))
    if (exchange !== undefined) prior.unshift(exchange)
  }
  const next = around.nextQuestion ? log.timeline.find(entry => entry.kind === 'user' && entry.seq > toSeq) : undefined
  const activeSkill = skillChanges.findLast(change => change.seq <= toSeq)?.skill
  const owner = turn.request?.owner ?? request?.owner
  const traceId = turn.request?.traceId ?? request?.traceId
  return {
    ...ref,
    turnIndex: log.outcomes.slice(0, position + 1).filter(candidate => !candidate.imported).length,
    ...owner === undefined ? {} : { owner },
    ...traceId === undefined ? {} : { traceId },
    startedAt: turn.startedAt,
    endedAt,
    outcome: kind,
    ...kind === 'errored' && turn.error !== undefined ? { error: turn.error } : {},
    ...request?.intake === undefined ? {} : { intake: { by: request.intake.by, decision: request.intake.decision, ...request.intake.verdict === undefined ? {} : { verdict: request.intake.verdict } } },
    contextKeys: Object.keys(request?.context ?? {}).sort(),
    ...activeSkill === undefined ? {} : { activeSkill },
    question: question?.kind === 'user' ? question.text : '',
    answer: lastAnswerOf(items),
    items,
    prior,
    ...next?.kind === 'user' ? { nextQuestion: next.text } : {},
  }
}
