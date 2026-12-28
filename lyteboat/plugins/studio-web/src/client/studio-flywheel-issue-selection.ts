/**
 * What the 问题 tab's batch bar offers for the issues a person selected: an
 * action only when every selected issue's status allows it, and a hint when
 * the selection shares none.
 * @module @lyteboat/studio-web/client/studio-flywheel-issue-selection
 */

import type { FlywheelIssueAction, FlywheelIssueStatus } from '@lyteboat/contracts/flywheel'
import { isStudioFlywheelIssueActionAllowed } from './studio-flywheel-labels.ts'

/** An action of the batch bar: one of the issue actions, or `restore`, which takes a rejection back. */
export type StudioFlywheelIssueBatchAction = FlywheelIssueAction | 'restore'

const ISSUE_ACTIONS: readonly FlywheelIssueAction[] = ['convert', 'fix', 'recheck', 'verify', 'reopen']

/**
 * @param statuses - the statuses of the selected issues.
 * @returns the actions every one of them allows, in the bar's order; none for an empty selection.
 */
export function studioFlywheelIssueBatchActions(statuses: readonly FlywheelIssueStatus[]): StudioFlywheelIssueBatchAction[] {
  if (statuses.length === 0) return []
  return [
    ...ISSUE_ACTIONS.filter(action => statuses.every(status => isStudioFlywheelIssueActionAllowed(action, status))),
    ...statuses.every(status => status === 'dismissed') ? ['restore' as const] : [],
  ]
}

/**
 * @param statuses - the statuses of the selected issues.
 * @returns why the bar offers nothing; null when it offers an action, and for an empty selection.
 */
export function studioFlywheelIssueBatchHint(statuses: readonly FlywheelIssueStatus[]): string | null {
  if (statuses.length === 0 || studioFlywheelIssueBatchActions(statuses).length > 0) return null
  return statuses.every(status => status === 'open') ? '待确认的问题要逐条点开确认' : '选中的问题状态不同，没有能一起做的操作'
}
