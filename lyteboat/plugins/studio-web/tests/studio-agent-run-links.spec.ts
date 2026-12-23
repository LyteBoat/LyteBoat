/**
 * Where an agent's overview leads, and the days it covers.
 * @module @lyteboat/studio-web/studio-agent-run-links.spec
 */

import type { StudioAgentRunBucket } from '@lyteboat/contracts/studio'
import { expect, test } from 'vitest'
import { studioAgentRunDaysIn, studioRunSessionsPath } from '../src/client/studio-agent-run-links.ts'
import { studioSessionListFilterIn } from '../src/client/studio-session-filter-conditions.ts'

const bucket = (startedAt: number, endedAt: number): StudioAgentRunBucket => ({ startedAt, endedAt }) as StudioAgentRunBucket

test('studioAgentRunDaysIn takes the days asked for, seven without them, and the last thirty of a longer range', () => {
  const daysIn = (query: string) => studioAgentRunDaysIn(new URLSearchParams(query), '2026-12-23')

  expect(daysIn('from=2026-12-01&day=2026-12-03')).toEqual({ fromDay: '2026-12-01', toDay: '2026-12-03' })
  expect(daysIn('')).toEqual({ fromDay: '2026-12-17', toDay: '2026-12-23' })
  expect(daysIn('from=2026-01-01&day=2026-12-20')).toEqual({ fromDay: '2026-11-21', toDay: '2026-12-20' })
})

test('studioRunSessionsPath opens the sessions on the buckets\' own time, their end left out, and only the turns asked for', () => {
  const start = Date.UTC(2026, 11, 20)
  const path = studioRunSessionsPath('/agents/desk', bucket(start, start + 1), bucket(start + 1, start + 3_600_000), 'errored')

  const filter = studioSessionListFilterIn(new URLSearchParams(path.split('?')[1]))
  expect(path.startsWith('/agents/desk/sessions?')).toBe(true)
  expect(new URLSearchParams(path.split('?')[1]).get('only')).toBe('errored')
  expect(filter).not.toEqual(studioSessionListFilterIn(new URLSearchParams()))
  expect(studioRunSessionsPath('/agents/desk', undefined, undefined)).toBe('/agents/desk/sessions')
})
