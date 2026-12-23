import type { LyteboatTurnOutcomeKind } from '@lyteboat/contracts'
import { STUDIO_SLOW_CALL_MS, type StudioTimelineItem } from '@lyteboat/contracts/studio'
import { describe, expect, test } from 'vitest'
import { STUDIO_SESSION_SLOW_MS } from '../src/client/studio-session-format.ts'
import {
  studioSessionFiguresOf,
  studioSessionRowIndexOfTurn,
  studioSessionRowNotes,
  studioSessionRowRecord,
  studioSessionRowsOf,
  studioSessionTimestampText,
} from '../src/client/studio-session-rows.ts'

type ItemOf<K extends StudioTimelineItem['kind']> = Extract<StudioTimelineItem, { kind: K }>

const user = (seq: number, turn: number, facts: Partial<ItemOf<'user'>> = {}): StudioTimelineItem => ({ kind: 'user', seq, turn, time: seq, text: '问', imported: false, ...facts })
const assistant = (seq: number, turn: number, facts: Partial<ItemOf<'assistant'>> = {}): StudioTimelineItem => ({ kind: 'assistant', seq, turn, time: seq, text: '答', answeredByAdmission: false, imported: false, ...facts })
const tool = (seq: number, turn: number, facts: Partial<ItemOf<'tool'>> = {}): StudioTimelineItem => ({ kind: 'tool', seq, turn, time: seq, callId: `call-${String(seq)}`, name: 'query_order', arguments: {}, result: '{}', isError: false, durationMs: 100, cards: [], pruned: false, ...facts })
const aux = (seq: number, turn: number, facts: Partial<ItemOf<'aux'>> = {}): StudioTimelineItem => ({ kind: 'aux', seq, turn, time: seq, purpose: 'intake', durationMs: 300, ...facts })
const turnEnd = (seq: number, turn: number, outcome: LyteboatTurnOutcomeKind = 'completed'): StudioTimelineItem => ({ kind: 'turn-end', seq, turn, time: seq, outcome })

/** Each row's status cell, as text. */
const notesOf = (items: StudioTimelineItem[]): string[][] => studioSessionRowsOf(items).map(row => studioSessionRowNotes(row).map(({ text, ms }) => ms === undefined ? text : `${text} ${String(ms)}`))

describe('the rows of a session', () => {
  test('a step that called tools joins the row of its first call, and the final answer keeps its own', () => {
    const rows = studioSessionRowsOf([user(1, 1), assistant(2, 1, { text: '先查订单' }), tool(3, 1), tool(4, 1), assistant(5, 1), turnEnd(6, 1)])

    expect(rows.map(row => [row.item.seq, row.step?.seq])).toEqual([[1, undefined], [3, 2], [4, undefined], [5, undefined]])
  })

  test('a side call between a step and its tool does not part them', () => {
    const rows = studioSessionRowsOf([assistant(1, 1, { text: '' }), aux(2, 1), tool(3, 1), turnEnd(4, 1)])

    expect(rows.map(row => [row.item.kind, row.step?.seq])).toEqual([['aux', undefined], ['tool', 1]])
  })

  test('a step that left neither text nor thinking has no row, and one with thinking only has', () => {
    const rows = studioSessionRowsOf([user(1, 1), assistant(2, 1, { text: '' }), turnEnd(3, 1, 'aborted'), user(4, 2), assistant(5, 2, { text: '', reasoning: '想' }), turnEnd(6, 2, 'stopped_by_limit')])

    expect(rows.map(row => row.item.seq)).toEqual([1, 4, 5])
  })

  test('a rule is drawn above a later turn only', () => {
    const rows = studioSessionRowsOf([user(1, 1), assistant(2, 1), turnEnd(3, 1), user(4, 2), assistant(5, 2)])

    expect(rows.map(row => row.startsLaterTurn)).toEqual([false, false, true, false])
  })

  test('a turn that failed before it left anything is a row of its own, and one that completed so is none', () => {
    const rows = studioSessionRowsOf([user(1, 1), turnEnd(2, 1), turnEnd(3, 2, 'errored'), turnEnd(4, 3)])

    expect(rows.map(row => [row.item.kind, row.startsLaterTurn, studioSessionRowNotes(row).map(note => note.text)])).toEqual([['user', false, []], ['turn-end', true, ['出错']]])
  })

  test('a session without items has no rows', () => {
    expect(studioSessionRowsOf([])).toEqual([])
  })
})

describe('the status cell', () => {
  test('a turn that did not complete marks its last row', () => {
    expect(notesOf([user(1, 1), turnEnd(2, 1, 'errored'), user(3, 2), tool(4, 2), turnEnd(5, 2, 'tool_stopped'), user(6, 3), assistant(7, 3), turnEnd(8, 3)])).toEqual([['出错'], [], ['工具结束'], [], []])
  })

  test('a failed, slow call that ended its turn says each thing once: its error, how slow, then the ending', () => {
    const call = tool(1, 1, { isError: true, durationMs: 12_000 })

    expect(notesOf([call, turnEnd(2, 1, 'errored')])).toEqual([['出错', '慢 12000']])
    expect(notesOf([call, turnEnd(2, 1, 'aborted')])).toEqual([['出错', '慢 12000', '已取消']])
  })

  test('the admission\'s answer says so before the turn\'s ending', () => {
    expect(notesOf([assistant(1, 1, { answeredByAdmission: true }), turnEnd(2, 1, 'rejected')])).toEqual([['准入代答', '准入拦截']])
  })

  test('imported answers are not the admission\'s, though the server says no model of this session gave them', () => {
    expect(notesOf([assistant(1, 0, { answeredByAdmission: true, imported: true })])).toEqual([[]])
  })

  test('a slow step that called a tool marks the tool\'s row', () => {
    expect(notesOf([assistant(1, 1, { llmMs: 14_000 }), tool(2, 1), turnEnd(3, 1)])).toEqual([['模型慢 14000']])
  })

  test('a side call says why it failed, then how long it took', () => {
    expect(notesOf([aux(1, 1, { failure: 'timeout' })])).toEqual([['timeout', '用时 300']])
  })

  test('a call is slow from the threshold the server counts by', () => {
    expect(STUDIO_SESSION_SLOW_MS).toBe(STUDIO_SLOW_CALL_MS)
    expect(notesOf([assistant(1, 1, { llmMs: STUDIO_SLOW_CALL_MS }), assistant(2, 1, { llmMs: STUDIO_SLOW_CALL_MS - 1 })])).toEqual([['慢 10000'], []])
  })
})

test('the figures count every call, and time the steps that called tools too', () => {
  const figures = studioSessionFiguresOf([user(1, 1), assistant(2, 1, { llmMs: 400 }), tool(3, 1, { isError: true }), tool(4, 1, { durationMs: 20_000 }), assistant(5, 1, { llmMs: 500 }), turnEnd(6, 1)])

  expect(figures).toEqual({ toolCalls: 2, toolErrors: 1, toolSlow: 1, totalMs: 21_000 })
  expect(studioSessionFiguresOf([user(1, 1)]).totalMs).toBeNull()
})

test('a link to a turn opens at its question, at its first row without one, and nowhere for an unknown turn', () => {
  const rows = studioSessionRowsOf([{ kind: 'compaction', seq: 1, turn: 1, time: 1, replaced: 3 }, user(2, 1), assistant(3, 1), turnEnd(4, 1), aux(5, 2), turnEnd(6, 2)])

  expect([1, 2, 9].map(turn => studioSessionRowIndexOfTurn(rows, turn))).toEqual([1, 3, -1])
})

describe('the stored record of a row', () => {
  const callEvent = { type: 'tool/call', seq: 3, data: { callId: 'call-3' } }
  const resultEvent = { type: 'tool/result', seq: 4, data: { message: { toolCallId: 'call-3' } } }
  const shortenedEvent = { type: 'tool/result', seq: 9, data: { message: { toolCallId: 'call-3' } } }
  const events = [{ type: 'user/message', seq: 1 }, callEvent, resultEvent, shortenedEvent]

  test('a message is its own event; a tool call comes with its original result', () => {
    const [question, call] = studioSessionRowsOf([user(1, 1), tool(3, 1)])

    expect(question && studioSessionRowRecord(question.item, events)).toEqual({ type: 'user/message', seq: 1 })
    expect(call && studioSessionRowRecord(call.item, events)).toEqual({ tool_call: callEvent, tool_result: resultEvent })
  })

  test('a call gets its own result when a model numbers its calls anew every turn', () => {
    const [, second] = studioSessionRowsOf([tool(3, 1, { callId: 'call_0' }), tool(7, 2, { callId: 'call_0' })])
    const result = (seq: number) => ({ type: 'tool/result', seq, data: { message: { toolCallId: 'call_0' } } })

    expect(second && studioSessionRowRecord(second.item, [result(4), result(8)])).toEqual({ tool_call: null, tool_result: result(8) })
  })

  test('a call without a result says null', () => {
    const [call] = studioSessionRowsOf([tool(3, 1)])

    expect(call && studioSessionRowRecord(call.item, [callEvent])).toEqual({ tool_call: callEvent, tool_result: null })
  })
})

test('a moment is written to the second, each part padded', () => {
  expect(studioSessionTimestampText(new Date(2026, 0, 2, 3, 4, 5).getTime())).toBe('2026-01-02 03:04:05')
})
