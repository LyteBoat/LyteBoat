/**
 * What the 问题 tab's batch bar offers for the issues a person selected: an
 * action only when every selected issue's status allows it, an eval case only
 * while none of them has one and one save can write them all, and a hint
 * when the selection shares no action or cannot go on to its cases.
 * @module @lyteboat/studio-web/client/studio-flywheel-issue-selection
 */

import type { FlywheelIssue, FlywheelIssueAction } from '@lyteboat/contracts/flywheel'
import { STUDIO_FLYWHEEL_CASES_WRITTEN_MAX, isStudioFlywheelIssueActionAllowed } from './studio-flywheel-labels.ts'

/** An action of the batch bar: one of the issue actions, or `restore`, which takes a rejection back. */
export type StudioFlywheelIssueBatchAction = FlywheelIssueAction | 'restore'

/** What the bar reads of a selected issue: its status, and the eval case it already has. */
type StudioFlywheelSelectedIssue = Pick<FlywheelIssue, 'status' | 'caseId'>

const ISSUE_ACTIONS: readonly FlywheelIssueAction[] = ['convert', 'fix', 'recheck', 'verify', 'reopen']

/** Why the selection gets no eval case although every status allows one; null when it gets one, and when a status does not allow it. */
function caseRefusalOf(issues: readonly StudioFlywheelSelectedIssue[]): string | null {
  if (issues.length === 0 || !issues.every(issue => isStudioFlywheelIssueActionAllowed('convert', issue.status))) return null
  if (issues.some(issue => issue.caseId !== undefined)) return '选中的问题里有已经转过用例的，一条问题只转一次'
  return issues.length > STUDIO_FLYWHEEL_CASES_WRITTEN_MAX ? `一次最多转 ${String(STUDIO_FLYWHEEL_CASES_WRITTEN_MAX)} 条评测用例` : null
}

/**
 * @param issues - the selected issues.
 * @returns the actions every one of them allows, in the bar's order; none for an empty selection. An issue gets one eval case and one save writes at most {@link STUDIO_FLYWHEEL_CASES_WRITTEN_MAX}, so `convert` is left out when an issue has its case and when more are selected.
 */
export function studioFlywheelIssueBatchActions(issues: readonly StudioFlywheelSelectedIssue[]): StudioFlywheelIssueBatchAction[] {
  if (issues.length === 0) return []
  const caseRefused = caseRefusalOf(issues) !== null
  return [
    ...ISSUE_ACTIONS.filter(action => !(action === 'convert' && caseRefused) && issues.every(issue => isStudioFlywheelIssueActionAllowed(action, issue.status))),
    ...issues.every(issue => issue.status === 'dismissed') ? ['restore' as const] : [],
  ]
}

/**
 * @param issues - the selected issues.
 * @returns what the bar says beside its buttons: why the selection gets no eval case, or why the bar offers nothing; null otherwise, and for an empty selection.
 */
export function studioFlywheelIssueBatchHint(issues: readonly StudioFlywheelSelectedIssue[]): string | null {
  const caseRefusal = caseRefusalOf(issues)
  if (caseRefusal !== null) return caseRefusal
  if (issues.length === 0 || studioFlywheelIssueBatchActions(issues).length > 0) return null
  return issues.every(issue => issue.status === 'open') ? '待确认的问题要逐条点开确认' : '选中的问题状态不同，没有能一起做的操作'
}
