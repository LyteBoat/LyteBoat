/**
 * How many demand merges this Studio made, per agent and in all. A merge
 * moves an agent's judged turns between capabilities, so every reused answer
 * computed before it is stale; the endpoints that reuse answers put a count
 * in the reuse key, and an answer made before a merge is never given again.
 * @module @lyteboat/studio-api/studio-flywheel-merge-counts
 */

/** The merges made since the Studio started. */
export class StudioFlywheelMergeCounts {
  private readonly byAgent = new Map<string, number>()
  private all = 0

  /** Count a merge of one agent's capabilities; called as soon as the store has made it. */
  record(agentId: string): void {
    this.byAgent.set(agentId, this.of(agentId) + 1)
    this.all += 1
  }

  /** The merges of one agent: part of the reuse key of an answer about that agent. */
  of(agentId: string): number {
    return this.byAgent.get(agentId) ?? 0
  }

  /** The merges of every agent: part of the reuse key of an answer about all of them. */
  total(): number {
    return this.all
  }
}
