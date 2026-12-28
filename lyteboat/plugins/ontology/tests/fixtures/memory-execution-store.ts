import type { OntologyExecutionEntry, OntologyExecutionStore, OntologyExecutionTransition } from '@lyteboat/contracts/ontology'

/** The execution ledger in memory, with the compare-and-move of the real store. */
export class MemoryExecutionStore implements OntologyExecutionStore {
  readonly entries = new Map<string, OntologyExecutionEntry>()
  /** Runs once after the next successful transition, as another caller racing this one would. */
  afterNextTransition: (() => Promise<void>) | undefined

  async createExecution(entry: OntologyExecutionEntry): Promise<OntologyExecutionEntry> {
    const existing = await this.getExecutionByRequestKey(entry.requestKey)
    if (existing !== undefined) return existing
    if (this.entries.has(entry.executionId)) throw new Error(`execution ${entry.executionId} belongs to another request key`)
    this.entries.set(entry.executionId, { ...entry })
    return { ...entry }
  }

  async getExecution(executionId: string): Promise<OntologyExecutionEntry | undefined> {
    const entry = this.entries.get(executionId)
    return entry === undefined ? undefined : { ...entry }
  }

  async getExecutionByRequestKey(requestKey: string): Promise<OntologyExecutionEntry | undefined> {
    const entry = [...this.entries.values()].find(candidate => candidate.requestKey === requestKey)
    return entry === undefined ? undefined : { ...entry }
  }

  async findExecutionsByFingerprint(fingerprint: string, statuses: readonly string[]): Promise<OntologyExecutionEntry[]> {
    return [...this.entries.values()]
      .filter(entry => entry.fingerprint === fingerprint && statuses.includes(entry.status))
      .toReversed()
      .map(entry => ({ ...entry }))
  }

  async transitionExecution(executionId: string, fromStatus: string, toStatus: string, transition: OntologyExecutionTransition): Promise<boolean> {
    const entry = this.entries.get(executionId)
    if (entry === undefined || entry.status !== fromStatus) return false
    const isKeyTaken = transition.requestKey !== undefined
      && [...this.entries.values()].some(other => other.executionId !== executionId && other.requestKey === transition.requestKey)
    if (isKeyTaken) return false
    this.entries.set(executionId, { ...entry, ...transition, status: toStatus })
    const afterTransition = this.afterNextTransition
    this.afterNextTransition = undefined
    await afterTransition?.()
    return true
  }
}
