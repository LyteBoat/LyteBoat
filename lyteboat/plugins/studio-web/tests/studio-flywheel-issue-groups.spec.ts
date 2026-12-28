import { describe, expect, test } from 'vitest'
import type { StudioFlywheelIssue } from '@lyteboat/contracts/studio-flywheel'
import { studioFlywheelIssueCategory, studioFlywheelIssueGroups } from '../src/client/studio-flywheel-issue-groups.ts'

const issueOf = (id: string, fields: Partial<StudioFlywheelIssue> = {}): StudioFlywheelIssue => ({
  id, agentId: 'desk', reviewId: 'review-1', sessionId: `session-${id}`, turn: 1, askedAt: 1, judgeStatus: 'done', verdict: 'bad', confirmState: 'confirmed', status: 'confirmed', reviewName: '深度评审', caseFile: null, ...fields,
})

describe('the category an issue is shown under', () => {
  test('is a person\'s correction when there is one, else the review\'s, else none', () => {
    expect(studioFlywheelIssueCategory({ categoryOverride: 'tool_misuse', failureCategory: 'answer_quality' })).toBe('tool_misuse')
    expect(studioFlywheelIssueCategory({ failureCategory: 'answer_quality' })).toBe('answer_quality')
    expect(studioFlywheelIssueCategory({})).toBeNull()
  })
})

describe('the issues grouped by type', () => {
  test('fall into one group per shown category and skill', () => {
    const groups = studioFlywheelIssueGroups([
      issueOf('a', { failureCategory: 'tool_misuse', skill: 'refund' }),
      issueOf('b', { failureCategory: 'tool_misuse', skill: 'exchange' }),
      issueOf('c', { failureCategory: 'answer_quality', categoryOverride: 'tool_misuse', skill: 'refund' }),
      issueOf('d', { failureCategory: 'tool_misuse' }),
      issueOf('e'),
    ])

    expect(groups.map(({ category, skill, issueIds }) => [category, skill, issueIds])).toEqual([
      ['tool_misuse', 'refund', ['a', 'c']],
      ['tool_misuse', 'exchange', ['b']],
      ['tool_misuse', null, ['d']],
      [null, null, ['e']],
    ])
  })

  test('come the largest first, and groups of one size in the list\'s order', () => {
    const groups = studioFlywheelIssueGroups([
      issueOf('a', { failureCategory: 'other' }),
      issueOf('b', { failureCategory: 'ungrounded' }),
      issueOf('c', { failureCategory: 'admission' }),
      issueOf('d', { failureCategory: 'admission' }),
      issueOf('e', { failureCategory: 'ungrounded' }),
      issueOf('f', { failureCategory: 'admission' }),
    ])

    expect(groups.map(({ category, count }) => [category, count])).toEqual([['admission', 3], ['ungrounded', 2], ['other', 1]])
    expect(new Set(groups.map(group => group.key)).size).toBe(3)
  })

  test('count each status, list each fix version once, and sample the first question still kept', () => {
    const [group] = studioFlywheelIssueGroups([
      issueOf('a', { failureCategory: 'other', status: 'fixed', fixVersion: 'v2' }),
      issueOf('b', { failureCategory: 'other', status: 'fixed', fixVersion: 'v1', questionExcerpt: '退掉第二个' }),
      issueOf('c', { failureCategory: 'other', status: 'open', confirmState: 'pending', questionExcerpt: '看看我的订单' }),
      issueOf('d', { failureCategory: 'other', status: 'verified', fixVersion: 'v2' }),
    ])

    expect(group).toMatchObject({
      count: 4,
      sampleQuestion: '退掉第二个',
      statusCounts: { open: 1, confirmed: 0, converted: 0, fixed: 2, verified: 1, reopened: 0, dismissed: 0 },
      fixVersions: ['v2', 'v1'],
    })
  })

  test('are none when no issue is listed', () => {
    expect(studioFlywheelIssueGroups([])).toEqual([])
  })
})
