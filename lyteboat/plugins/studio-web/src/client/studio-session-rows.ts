/**
 * What a session's timeline draws, folded from its items: one row per item,
 * except a model step that called tools, which joins the row of its first
 * call, and a turn's end, which marks the turn's last row when the turn did
 * not simply complete, or is a row itself when nothing else of the turn is.
 * Also what a row says about itself in its status cell,
 * the session's figures, and the stored events behind one row.
 * @module @lyteboat/studio-web/client/studio-session-rows
 */

import type { JsonValue, LyteboatTurnOutcomeKind } from '@lyteboat/contracts'
import type { StudioTimelineItem } from '@lyteboat/contracts/studio'
import { STUDIO_SESSION_SLOW_MS } from './studio-session-format.ts'

/** What a row shows; a turn's end only of a turn that failed before it left anything else. */
type StudioSessionRowItem = StudioTimelineItem

/** A model's step; it is a row of its own unless it called a tool. */
export type StudioSessionStepItem = Extract<StudioTimelineItem, { kind: 'assistant' }>

/** One row of the timeline. */
export interface StudioSessionRow {
  item: StudioSessionRowItem
  /** On the first tool call of a step: the step, with what the model wrote before the call. */
  step?: StudioSessionStepItem
  /** On a turn's last row: how the turn ended, unless it completed. */
  outcome?: LyteboatTurnOutcomeKind
  /** A later turn begins here, so a rule is drawn above. */
  startsLaterTurn: boolean
}

/** One thing a row's status cell says. */
export interface StudioSessionRowNote {
  text: string
  /** A duration, written after the text. */
  ms?: number
  tone: 'err' | 'warn' | 'slow' | 'muted'
  /** Whether only lyteboat has it. */
  lyteboatOnly: boolean
}

/** A session's figures: its tool calls, and the time its models and tools took. */
export interface StudioSessionFigures {
  toolCalls: number
  toolErrors: number
  toolSlow: number
  /** Null when nothing was timed. */
  totalMs: number | null
}

const STUDIO_TURN_OUTCOME_NOTES: Record<Exclude<LyteboatTurnOutcomeKind, 'completed'>, Pick<StudioSessionRowNote, 'text' | 'tone'>> = {
  errored: { text: '出错', tone: 'err' },
  stopped_by_limit: { text: '超出上限', tone: 'err' },
  aborted: { text: '已取消', tone: 'warn' },
  rejected: { text: '准入拦截', tone: 'warn' },
  tool_stopped: { text: '工具结束', tone: 'muted' },
}

/** Whether the step at `index` called a tool: a call comes before the turn's next message, next step, or end. */
function studioSessionStepCallsTool(items: readonly StudioTimelineItem[], index: number): boolean {
  const next = items.slice(index + 1).find(item => item.kind === 'user' || item.kind === 'assistant' || item.kind === 'tool' || item.kind === 'turn-end')
  return next?.kind === 'tool'
}

/**
 * @param items - a session's items, in log order.
 * @returns its rows, in the same order. A step without text, thinking, or a call left nothing to show and has none.
 */
export function studioSessionRowsOf(items: readonly StudioTimelineItem[]): StudioSessionRow[] {
  const rows: StudioSessionRow[] = []
  let step: StudioSessionStepItem | undefined
  items.forEach((item, index) => {
    if (item.kind === 'turn-end') {
      const last = rows.findLast(row => row.item.turn === item.turn)
      if (item.outcome === 'completed') return
      if (last !== undefined) {
        last.outcome = item.outcome
        return
      }
    }
    if (item.kind === 'assistant') {
      if (studioSessionStepCallsTool(items, index)) {
        step = item
        return
      }
      if (item.text === '' && item.reasoning === undefined) return
    }
    const previous = rows.at(-1)
    const joined = item.kind === 'tool' ? step : undefined
    if (item.kind === 'tool') step = undefined
    rows.push({ item, ...joined === undefined ? {} : { step: joined }, ...item.kind === 'turn-end' ? { outcome: item.outcome } : {}, startsLaterTurn: previous !== undefined && previous.item.turn !== item.turn })
  })
  return rows
}

/** The row a link to `turn` opens at: the turn's question, else the turn's first row; -1 without one. */
export function studioSessionRowIndexOfTurn(rows: readonly StudioSessionRow[], turn: number): number {
  const question = rows.findIndex(({ item }) => item.turn === turn && item.kind === 'user')
  return question >= 0 ? question : rows.findIndex(({ item }) => item.turn === turn)
}

function studioSessionSlowNotes(ms: number | undefined): StudioSessionRowNote[] {
  if (ms === undefined || ms < STUDIO_SESSION_SLOW_MS) return []
  return [{ text: '慢', ms, tone: 'slow', lyteboatOnly: false }]
}

function studioSessionItemNotes(item: StudioSessionRowItem): StudioSessionRowNote[] {
  switch (item.kind) {
    case 'tool': return [...item.isError ? [{ text: '出错', tone: 'err' as const, lyteboatOnly: false }] : [], ...studioSessionSlowNotes(item.durationMs)]
    case 'assistant': return [...item.answeredByAdmission && !item.imported ? [{ text: '准入代答', tone: 'warn' as const, lyteboatOnly: true }] : [], ...studioSessionSlowNotes(item.llmMs)]
    case 'aux': return item.failure === undefined ? [] : [{ text: item.failure, tone: 'err', lyteboatOnly: true }]
    case 'user':
    case 'skill':
    case 'compaction':
    case 'turn-end': return []
  }
}

/** What a row's status cell says: the row's own notes, a slow model step that made the call, how its turn ended, then a side call's duration. */
export function studioSessionRowNotes({ item, step, outcome }: StudioSessionRow): StudioSessionRowNote[] {
  const notes = [...studioSessionItemNotes(item), ...studioSessionSlowNotes(step?.llmMs).map(note => ({ ...note, text: '模型慢', lyteboatOnly: true }))]
  if (outcome !== undefined && outcome !== 'completed') {
    const ending = STUDIO_TURN_OUTCOME_NOTES[outcome]
    if (!notes.some(note => note.text === ending.text)) notes.push({ ...ending, lyteboatOnly: true })
  }
  if (item.kind === 'aux') notes.push({ text: '用时', ms: item.durationMs, tone: 'muted', lyteboatOnly: true })
  return notes
}

/** The figures of a session's items; a slow call is one of {@link STUDIO_SESSION_SLOW_MS} or more. */
export function studioSessionFiguresOf(items: readonly StudioTimelineItem[]): StudioSessionFigures {
  const calls = items.filter(item => item.kind === 'tool')
  const timings = items.flatMap((item) => {
    const ms = item.kind === 'tool' ? item.durationMs : item.kind === 'assistant' ? item.llmMs : undefined
    return ms === undefined ? [] : [ms]
  })
  return {
    toolCalls: calls.length,
    toolErrors: calls.filter(call => call.isError).length,
    toolSlow: calls.filter(call => (call.durationMs ?? 0) >= STUDIO_SESSION_SLOW_MS).length,
    totalMs: timings.length === 0 ? null : timings.reduce((sum, ms) => sum + ms, 0),
  }
}

function isStudioJsonObject(value: JsonValue | undefined): value is { [key: string]: JsonValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Whether a stored event is the result of a call at `seq`; some models number their calls anew every turn. */
function isStudioToolResultOf(event: JsonValue, { callId, seq }: { callId: string; seq: number }): boolean {
  if (!isStudioJsonObject(event) || Number(event['seq']) <= seq || event['type'] !== 'tool/result' || !isStudioJsonObject(event['data'])) return false
  const { message } = event['data']
  return isStudioJsonObject(message) && message['toolCallId'] === callId
}

/**
 * The stored events behind a row.
 * @param item - the row's item.
 * @param events - the session's log, as stored.
 * @returns the event the row shows; for a tool call, the call and its result. What the log lacks is null.
 */
export function studioSessionRowRecord(item: StudioSessionRowItem, events: readonly JsonValue[]): JsonValue {
  const own = events.find(event => isStudioJsonObject(event) && event['seq'] === item.seq) ?? null
  if (item.kind !== 'tool') return own
  // The first one: a later, shortened copy comes after it in the log.
  return { tool_call: own, tool_result: events.find(event => isStudioToolResultOf(event, item)) ?? null }
}

/** A moment as the detail writes it, `2026-12-20 14:32:42` in the browser's time zone. */
export function studioSessionTimestampText(epochMs: number): string {
  const date = new Date(epochMs)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** A row's number as the detail and the raw record name it: `01`. */
export function studioSessionRowNumber(index: number): string {
  return String(index + 1).padStart(2, '0')
}
