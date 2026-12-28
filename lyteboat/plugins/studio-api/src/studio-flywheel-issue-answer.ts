/**
 * A review turn or an issue as the flywheel's endpoints answer it: the
 * store's row, the name of its review, and where its eval case file is.
 * @module @lyteboat/studio-api/studio-flywheel-issue-answer
 */

import type { FlywheelIssue } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelIssue } from '@lyteboat/contracts/studio-flywheel'
import { studioFlywheelCaseFileOf } from './studio-flywheel-case-file.ts'

/**
 * @param issue - a review turn.
 * @param reviewName - the name of its review; null once the review was deleted.
 * @returns the review turn as an endpoint answers it.
 */
export function studioFlywheelIssueOf(issue: FlywheelIssue, reviewName: string | null): StudioFlywheelIssue {
  return { ...issue, reviewName, caseFile: issue.caseId === undefined ? null : studioFlywheelCaseFileOf(issue.caseId) }
}
