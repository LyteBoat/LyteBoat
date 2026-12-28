/**
 * How many times this Studio changed an agent's issues: a decision, a fix, a
 * verification, a case written, a review deleted. The fleet summary an editor
 * reads counts issues and is reused for a while; it puts this count in its
 * reuse key, so an answer made before a change is never given again. What a
 * scoring process writes is not counted here and shows once the reuse ends.
 * @module @lyteboat/studio-api/studio-flywheel-issue-writes
 */

/** The issue changes made since the Studio started. */
export class StudioFlywheelIssueWrites {
  private changes = 0

  /** Count one change; called as soon as the store has made it. */
  record(): void {
    this.changes += 1
  }

  /** The changes so far: part of the reuse key of an answer that counts issues. */
  total(): number {
    return this.changes
  }
}
