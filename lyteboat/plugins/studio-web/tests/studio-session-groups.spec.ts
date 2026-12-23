import type { LyteboatRequestOwner } from '@lyteboat/contracts'
import type { StudioSessionSummary } from '@lyteboat/contracts/studio'
import { expect, test } from 'vitest'
import { studioSessionGroupsOf } from '../src/client/studio-session-groups.ts'

function session(sessionId: string, owner?: LyteboatRequestOwner): StudioSessionSummary {
  return {
    sessionId, ...owner === undefined ? {} : { owner }, createdAt: 0, updatedAt: 0, messageCount: 2, turnCount: 1,
    errorCount: 0, rejectedCount: 0, abortedCount: 0, slowCount: 0, openTurn: false, seeded: false,
  }
}

test('sessions gather under their owners, in the order the owners first appear', () => {
  const groups = studioSessionGroupsOf([
    session('s3', { kind: 'user', id: 'bob' }),
    session('s2', { kind: 'user', id: 'alice' }),
    session('s1', { kind: 'user', id: 'bob' }),
  ])

  expect(groups.map(group => [group.owner?.id, group.sessions.map(item => item.sessionId)])).toEqual([['bob', ['s3', 's1']], ['alice', ['s2']]])
})

test('an operator and a user of the same id, and sessions of no owner, stay apart', () => {
  const groups = studioSessionGroupsOf([session('s3', { kind: 'user', id: 'admin' }), session('s2', { kind: 'operator', id: 'admin' }), session('s1')])

  expect(groups.map(group => group.key)).toEqual(['user:admin', 'operator:admin', '(anonymous)'])
})
