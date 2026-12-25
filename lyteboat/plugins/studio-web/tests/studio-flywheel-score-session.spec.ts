import { describe, expect, test } from 'vitest'
import type { StudioTimelineItem } from '@lyteboat/contracts/studio'
import type { StudioFlywheelSessionScores, StudioFlywheelTurnScore } from '@lyteboat/contracts/studio-flywheel'
import { readStudioFlywheelSessionScores, studioFlywheelScoreBadgeText, studioFlywheelScoreOfRow } from '../src/client/studio-flywheel-score-session.ts'

const turnScore = (turn: number, fields: Partial<StudioFlywheelTurnScore> = {}): StudioFlywheelTurnScore => ({
  turn, score: 4.2, verdict: 'good', boundary: 'in_scope', verification: 'light_only', dimensionScores: { task_resolution: 4, groundedness: 4, skill_match: 5 }, evaluatedAt: 1, ...fields,
})

/** A page reader over fixture pages, recording the offsets it was asked for. */
const pagesOf = (total: number, pages: Record<number, StudioFlywheelTurnScore[]>) => {
  const offsets: number[] = []
  const readPage = (offset: number): Promise<StudioFlywheelSessionScores> => {
    offsets.push(offset)
    return Promise.resolve({ evaluations: pages[offset] ?? [], total })
  }
  return { offsets, readPage }
}

const wanted = (): boolean => false

describe('a session\'s scores', () => {
  test('are read page after page until the total, and keyed by turn', async () => {
    const { offsets, readPage } = pagesOf(3, { 0: [turnScore(1), turnScore(2, { score: 1.5, verdict: 'bad' })], 2: [turnScore(5)] })

    const scores = await readStudioFlywheelSessionScores(readPage, wanted)

    expect(offsets).toEqual([0, 2])
    expect([...scores?.keys() ?? []]).toEqual([1, 2, 5])
    expect(scores?.get(2)?.verdict).toBe('bad')
    expect(scores?.get(3)).toBeUndefined()
  })

  test('take one call when the session has no judged turn', async () => {
    const { offsets, readPage } = pagesOf(0, {})

    expect((await readStudioFlywheelSessionScores(readPage, wanted))?.size).toBe(0)
    expect(offsets).toEqual([0])
  })

  test('stop at a page that comes back empty before the total', async () => {
    const { offsets, readPage } = pagesOf(9, { 0: [turnScore(1)] })

    expect([...(await readStudioFlywheelSessionScores(readPage, wanted))?.keys() ?? []]).toEqual([1])
    expect(offsets).toEqual([0, 1])
  })

  test('read no further page and answer nothing once they are no longer wanted', async () => {
    const { offsets, readPage } = pagesOf(3, { 0: [turnScore(1)], 1: [turnScore(2)], 2: [turnScore(3)] })
    const leftAfterFirstPage = (): boolean => offsets.length >= 1

    expect(await readStudioFlywheelSessionScores(readPage, leftAfterFirstPage)).toBeNull()
    expect(offsets).toEqual([0])
  })

  test('fail as the page that failed', async () => {
    await expect(readStudioFlywheelSessionScores(() => Promise.reject(new Error('not_found')), wanted)).rejects.toThrow('not_found')
  })
})

describe('the score a timeline row carries', () => {
  const scores = new Map([[2, turnScore(2)]])
  const at = { seq: 1, time: 0 }
  const question = (turn: number, imported = false): StudioTimelineItem => ({ kind: 'user', ...at, turn, text: 'hi', imported })

  test('is its turn\'s on the question that opened the turn', () => {
    expect(studioFlywheelScoreOfRow(scores, question(2))?.turn).toBe(2)
  })

  test('is none on a turn without a score, on imported history, and on every row but the question', () => {
    const rows: StudioTimelineItem[] = [
      question(1),
      question(2, true),
      { kind: 'assistant', ...at, turn: 2, text: 'ok', answeredByAdmission: false, imported: false },
      { kind: 'tool', ...at, turn: 2, callId: 'c', name: 'lookup', arguments: {}, isError: false, cards: [], pruned: false },
      { kind: 'skill', ...at, turn: 2, skill: 'refund' },
      { kind: 'aux', ...at, turn: 2, purpose: 'router', durationMs: 5 },
      { kind: 'compaction', ...at, turn: 2, replaced: 4 },
      { kind: 'turn-end', ...at, turn: 2, outcome: 'errored' },
    ]

    expect(rows.map(row => studioFlywheelScoreOfRow(scores, row))).toEqual(rows.map(() => undefined))
  })
})

describe('a score\'s badge', () => {
  test('writes the score with one decimal in the verdict\'s tone, and lists the dimensions and the summary in its tooltip', () => {
    expect(studioFlywheelScoreBadgeText(turnScore(1, { score: 4.25, summary: '答对了，引用了订单。' }))).toEqual({
      score: '4.3',
      tone: 'ok',
      title: '自动评分：任务解决 4/5 · 结果忠实 4/5 · 技能匹配 5/5\n答对了，引用了订单。',
    })
  })

  test('takes each verdict\'s tone', () => {
    const toneOf = (verdict: StudioFlywheelTurnScore['verdict']): string => studioFlywheelScoreBadgeText(turnScore(1, { verdict })).tone

    expect((['good', 'fair', 'bad', 'uncertain'] as const).map(toneOf)).toEqual(['ok', 'warn', 'err', 'idle'])
  })

  test('shows a dash without a score and one tooltip line without a summary', () => {
    expect(studioFlywheelScoreBadgeText(turnScore(1, { score: null, verdict: 'uncertain', dimensionScores: {} }))).toEqual({
      score: '—',
      tone: 'idle',
      title: '自动评分：任务解决 — · 结果忠实 — · 技能匹配 —',
    })
  })
})
