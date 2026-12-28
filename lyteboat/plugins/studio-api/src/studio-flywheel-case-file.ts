/**
 * How an issue's eval case becomes a file in the agent's directory:
 * `<agent dir>/evals/<case id>.yml`, one case per file, in the format the
 * eval runner reads. The case id is `flywheel-` and the head of the issue's
 * id. A file is created, never replaced: an existing one is a conflict, and
 * the path must stay inside the agent's directory.
 * @module @lyteboat/studio-api/studio-flywheel-case-file
 */

import type { JsonValue } from '@lyteboat/contracts'
import type { FlywheelIssue } from '@lyteboat/contracts/flywheel'
import type { StudioEvalExpect } from '@lyteboat/contracts/studio'

/** One case as it is written: its context values, its messages, and what the last of them must show. */
interface StudioFlywheelCaseContent {
  context: { [key: string]: JsonValue }
  /** The messages in order; only the last carries expectations. */
  turns: { message: string }[]
  expect: StudioEvalExpect
}

/** How a write ended: the file, relative to the agent's directory, or why there is none. */
type StudioFlywheelCaseFileWrite =
  | { written: true; caseId: string; file: string }
  | { written: false; reason: 'conflict' | 'outside_agent'; message: string }

/** How many characters of an issue's id its case id carries. */
const CASE_ID_ISSUE_CHARS = 12

/**
 * @param issue - an issue.
 * @returns the id of its eval case: `flywheel-` and the first 12 characters of the issue's id.
 */
export function studioFlywheelCaseIdOf(issue: Pick<FlywheelIssue, 'id'>): string {
  return `flywheel-${issue.id.slice(0, CASE_ID_ISSUE_CHARS)}`
}

/**
 * @param caseId - an eval case's id.
 * @returns its file, relative to the agent's directory.
 */
export function studioFlywheelCaseFileOf(caseId: string): string {
  return `evals/${caseId}.yml`
}

/**
 * Write an issue's case file, creating `evals/` when it is missing.
 * @param agentDir - the agent's directory.
 * @param issue - the issue; its session and turn are the case's `source`.
 * @param content - the case, already redacted.
 * @returns the file written, or why none was: an existing file is left untouched.
 */
export function writeStudioFlywheelCaseFile(agentDir: string, issue: FlywheelIssue, content: StudioFlywheelCaseContent): Promise<StudioFlywheelCaseFileWrite> {
  void [agentDir, issue, content]
  throw new Error('not implemented')
}

/**
 * Remove a case file this module wrote, when the eval runner refused it.
 * @param agentDir - the agent's directory.
 * @param file - the file, relative to the agent's directory, as the write answered it.
 */
export function removeStudioFlywheelCaseFile(agentDir: string, file: string): Promise<void> {
  void [agentDir, file]
  throw new Error('not implemented')
}
