/**
 * How an issue's eval case becomes a file in the agent's directory:
 * `<agent dir>/evals/<case id>.yml`, one case per file, in the format the
 * eval runner reads. The case id is `flywheel-` and the head of the issue's
 * id. A file is created, never replaced: an existing one is a conflict, and
 * the path must stay inside the agent's directory, whose `evals` must be a
 * directory.
 * @module @lyteboat/studio-api/studio-flywheel-case-file
 */

import { lstat, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { dump } from 'js-yaml'
import type { JsonValue } from '@lyteboat/contracts'
import type { FlywheelIssue } from '@lyteboat/contracts/flywheel'
import type { StudioEvalExpect } from '@lyteboat/contracts/studio'
import { editableStudioSkillFile } from './studio-skill-hotfix.ts'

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
  | { written: false; reason: 'conflict' | 'outside_agent' | 'not_a_directory'; message: string }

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

function isPresent(path: string): Promise<boolean> {
  // Not followed: a link stands at its path whether or not it leads anywhere.
  return lstat(path).then(() => true, () => false)
}

/** The real `evals/` of an agent's directory, made when missing; or why no case file can stand in it: it leads out of the agent's directory or nowhere, or it is no directory. */
async function caseDirectoryOf(agentDir: string): Promise<{ usable: true; dir: string } | { usable: false; reason: 'outside_agent' | 'not_a_directory'; why: string }> {
  const evalsDir = join(agentDir, 'evals')
  if (!await isPresent(evalsDir)) await mkdir(evalsDir, { recursive: true })
  const dir = editableStudioSkillFile(evalsDir, agentDir)
  if (dir === undefined) return { usable: false, reason: 'outside_agent', why: 'evals/ of the agent leads out of the agent\'s directory' }
  return (await stat(dir)).isDirectory() ? { usable: true, dir } : { usable: false, reason: 'not_a_directory', why: 'evals of the agent is a file, not a directory' }
}

function caseFileTextOf(caseId: string, issue: FlywheelIssue, content: StudioFlywheelCaseContent): string {
  const lastTurn = content.turns.length - 1
  const evalCase = {
    id: caseId,
    source: { session_id: issue.sessionId, turn: issue.turn },
    ...Object.keys(content.context).length === 0 ? {} : { context: content.context },
    turns: content.turns.map(({ message }, position) => position === lastTurn ? { message, expect: content.expect } : { message }),
  }
  return dump({ cases: [evalCase] }, { lineWidth: -1, noRefs: true })
}

/**
 * Write an issue's case file, creating `evals/` when it is missing.
 * @param agentDir - the agent's directory.
 * @param issue - the issue; its session and turn are the case's `source`.
 * @param content - the case, already redacted.
 * @returns the file written, or why none was: an existing file is left untouched.
 */
export async function writeStudioFlywheelCaseFile(agentDir: string, issue: FlywheelIssue, content: StudioFlywheelCaseContent): Promise<StudioFlywheelCaseFileWrite> {
  const caseId = studioFlywheelCaseIdOf(issue)
  const file = studioFlywheelCaseFileOf(caseId)
  const evalsDir = await caseDirectoryOf(agentDir)
  if (!evalsDir.usable) return { written: false, reason: evalsDir.reason, message: `${evalsDir.why}, so ${file} is not written` }
  const path = join(evalsDir.dir, basename(file))
  try {
    // `wx` creates the file or fails: a case is written once and never replaced, a link at its path included.
    await writeFile(path, caseFileTextOf(caseId, issue, content), { flag: 'wx' })
  } catch (error: unknown) {
    if (await isPresent(path)) return { written: false, reason: 'conflict', message: `${file} exists already; a case file is never replaced` }
    throw error
  }
  return { written: true, caseId, file }
}

/**
 * Remove a case file this module wrote, when the eval runner refused it.
 * @param agentDir - the agent's directory.
 * @param file - the file, relative to the agent's directory, as the write answered it.
 */
export async function removeStudioFlywheelCaseFile(agentDir: string, file: string): Promise<void> {
  await rm(join(agentDir, file), { force: true })
}
