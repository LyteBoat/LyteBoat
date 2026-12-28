/**
 * The 问题 tab's 按类型分组 view: the listed issues grouped by the category
 * they are shown under and the skill their turn ran under.
 * @module @lyteboat/studio-web/client/studio-flywheel-issue-groups
 */

import type { FlywheelFailureCategory, FlywheelIssueStatus } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelIssue } from '@lyteboat/contracts/studio-flywheel'

/** One group of issues. */
export interface StudioFlywheelIssueGroup {
  key: string
  /** Null for issues without a category. */
  category: FlywheelFailureCategory | null
  skill: string | null
  count: number
  /** The question of the group's first issue that still has one. */
  sampleQuestion: string | null
  statusCounts: Readonly<Record<FlywheelIssueStatus, number>>
  /** The versions the group's issues were marked fixed in, each once, in the list's order. */
  fixVersions: string[]
  issueIds: string[]
}

/** The category a row shows: a person's correction over the review's own. */
export function studioFlywheelIssueCategory({ categoryOverride, failureCategory }: Pick<StudioFlywheelIssue, 'categoryOverride' | 'failureCategory'>): FlywheelFailureCategory | null {
  return categoryOverride ?? failureCategory ?? null
}

const NO_ISSUES: Readonly<Record<FlywheelIssueStatus, number>> = { open: 0, confirmed: 0, converted: 0, fixed: 0, verified: 0, reopened: 0, dismissed: 0 }

/**
 * @param issues - the issues the tab lists.
 * @returns their groups, the largest first; groups of one size keep the list's order.
 */
export function studioFlywheelIssueGroups(issues: readonly StudioFlywheelIssue[]): StudioFlywheelIssueGroup[] {
  const groups = new Map<string, StudioFlywheelIssueGroup>()
  for (const issue of issues) {
    const category = studioFlywheelIssueCategory(issue)
    const skill = issue.skill ?? null
    const key = JSON.stringify([category, skill])
    const group = groups.get(key) ?? { key, category, skill, count: 0, sampleQuestion: null, statusCounts: NO_ISSUES, fixVersions: [], issueIds: [] }
    const { fixVersion } = issue
    groups.set(key, {
      ...group,
      count: group.count + 1,
      sampleQuestion: group.sampleQuestion ?? issue.questionExcerpt ?? null,
      statusCounts: { ...group.statusCounts, [issue.status]: group.statusCounts[issue.status] + 1 },
      fixVersions: fixVersion === undefined || group.fixVersions.includes(fixVersion) ? group.fixVersions : [...group.fixVersions, fixVersion],
      issueIds: [...group.issueIds, issue.id],
    })
  }
  return [...groups.values()].sort((a, b) => b.count - a.count)
}
