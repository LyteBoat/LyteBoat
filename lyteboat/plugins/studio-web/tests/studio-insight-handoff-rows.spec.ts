import { expect, test } from 'vitest'
import { studioInsightHandoffRows } from '../src/client/studio-insight-handoff-rows.ts'

test('every handoff key is a row whose turns are all intercepted ones, with a bar relative to the largest key', () => {
  const rows = studioInsightHandoffRows({ totalCount: 5, channels: [{ key: 'human_agent', turnCount: 4 }, { key: 'other_desk', turnCount: 1 }] })

  expect(rows).toEqual([
    { key: 'human_agent', turnCount: 4, ratio: 1, interceptedCount: 4, suggestedCount: 0 },
    { key: 'other_desk', turnCount: 1, ratio: 0.25, interceptedCount: 1, suggestedCount: 0 },
  ])
})

test('a handoff key without turns has an empty bar, and no key gives no row', () => {
  expect(studioInsightHandoffRows({ totalCount: 0, channels: [{ key: 'human_agent', turnCount: 0 }] })).toEqual([{ key: 'human_agent', turnCount: 0, ratio: 0, interceptedCount: 0, suggestedCount: 0 }])
  expect(studioInsightHandoffRows({ totalCount: 0, channels: [] })).toEqual([])
})
