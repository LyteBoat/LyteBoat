/**
 * How a turn counts for the Studio: every outcome kind, with a failed tool and
 * without one, and dsh's `skill` tool, which does not count.
 */
import { describe, expect, it } from 'vitest'
import { sessionTurnStatusOf } from '../src/session-turn-status.ts'

describe('sessionTurnStatusOf', () => {
  it.each([
    ['completed', { errored: false, unfinished: false, intercepted: false }],
    ['tool_stopped', { errored: false, unfinished: false, intercepted: false }],
    ['errored', { errored: true, unfinished: true, intercepted: false }],
    ['stopped_by_limit', { errored: true, unfinished: true, intercepted: false }],
    ['rejected', { errored: false, unfinished: false, intercepted: true }],
    ['aborted', { errored: false, unfinished: false, intercepted: true }],
  ] as const)('counts a turn that ended %s, and as errored too once a tool failed in it', (outcome, status) => {
    expect(sessionTurnStatusOf({ outcome, tools: [{ name: 'lookup', isError: false }] })).toEqual(status)
    expect(sessionTurnStatusOf({ outcome, tools: [{ name: 'lookup', isError: true }] })).toEqual({ ...status, errored: true })
  })

  it('leaves out a failed skill load, which turn metrics do not record', () => {
    expect(sessionTurnStatusOf({ outcome: 'completed', tools: [{ name: 'skill', isError: true }] }).errored).toBe(false)
  })
})
