import { describe, expect, test } from 'vitest'
import {
  activeStudioSessionFilterCount,
  defaultStudioSessionListFilter,
  recentStudioSessionDateRange,
  studioSessionDateRangeError,
  studioSessionListFilterIn,
  studioSessionListQuery,
  studioSessionListSearch,
  studioSessionTimeScopeLabel,
} from '../src/client/studio-session-filter-conditions.ts'

// The inputs are in the browser's zone, so the tests build their moments in the process's.
const at = (hour: number, minute: number, day = 21): number => new Date(2026, 11, day, hour, minute).getTime()

describe('the query a filter asks for', () => {
  test('the default filter asks for every session', () => {
    expect(studioSessionListQuery(defaultStudioSessionListFilter())).toEqual({})
  })

  test('a typed window counts its last minute in full', () => {
    const query = studioSessionListQuery({ ...defaultStudioSessionListFilter(), timeScope: 'custom', range: { since: '2026/12/21 09:00', until: '2026/12/21 09:30' } })

    expect(query).toEqual({ since: at(9, 0), until: at(9, 31) - 1 })
  })

  test('the errored and intercepted conditions become turn statuses', () => {
    const query = studioSessionListQuery({ ...defaultStudioSessionListFilter(), erroredOnly: true, interceptedOnly: true })

    expect(query).toEqual({ status: ['errored', 'intercepted'] })
  })
})

describe('a typed window', () => {
  test.each([
    ['complete and in order', { since: '2026/12/21 09:00', until: '2026/12/21 09:00' }, null],
    ['with an empty end', { since: '2026/12/21 09:00', until: '' }, '请输入完整的开始和结束时间'],
    ['reversed', { since: '2026/12/21 10:00', until: '2026/12/21 09:00' }, '请使用 YYYY/MM/DD HH:mm 格式，并检查时间顺序'],
    ['on a day the calendar does not have', { since: '2026/02/31 10:00', until: '2026/12/21 09:00' }, '请使用 YYYY/MM/DD HH:mm 格式，并检查时间顺序'],
  ])('%s', (_, range, error) => {
    expect(studioSessionDateRangeError(range)).toBe(error)
  })
})

describe('a link into the sessions', () => {
  test('carries its window and turn status to the list', () => {
    const search = studioSessionListSearch({ since: at(9, 0), until: at(10, 0) - 1 }, 'errored')

    const filter = studioSessionListFilterIn(new URLSearchParams(search))

    expect(search).toBe(`since=${String(at(9, 0))}&until=${String(at(10, 0) - 1)}&only=errored`)
    expect(studioSessionListQuery(filter)).toEqual({ since: at(9, 0), until: at(10, 0) - 1, status: ['errored'] })
  })

  test('a URL without conditions, or with an unknown status, opens the default list', () => {
    const filter = studioSessionListFilterIn(new URLSearchParams('since=abc&until=1&only=slow'))

    expect(activeStudioSessionFilterCount(filter)).toBe(0)
    expect(studioSessionListQuery(filter)).toEqual({})
  })
})

describe('the time scope in words', () => {
  const now = at(15, 0)
  const custom = (since: string, until: string): string =>
    studioSessionTimeScopeLabel({ ...defaultStudioSessionListFilter(), timeScope: 'custom', range: { since, until } }, now)

  test('leaves today out, and names another day', () => {
    expect(custom('2026/12/21 09:00', '2026/12/21 10:00')).toBe('09:00 至 10:00')
    expect(custom('2026/12/20 09:00', '2026/12/20 10:00')).toBe('12/20 09:00 至 10:00')
    expect(custom('2026/12/20 09:00', '2026/12/21 10:00')).toBe('12/20 09:00 至 12/21 10:00')
  })

  test('the recent scope is the two hours before now', () => {
    expect(recentStudioSessionDateRange(now)).toEqual({ since: '2026/12/21 13:00', until: '2026/12/21 15:00' })
    expect(studioSessionTimeScopeLabel({ ...defaultStudioSessionListFilter(), timeScope: 'recent' }, now)).toBe('近 2 小时')
  })
})
