/**
 * Which lines of the graph one validation or one query walked and where it
 * stopped. Kept in memory only; the engine writes it as it goes.
 * @module @lyteboat/ontology/ontology-run-trace
 */

import type { OntologyEdgeKind } from '@lyteboat/contracts/ontology'
import type { OntologyDecision } from './ontology-decision.ts'

/** How walking one line ended. */
export type OntologyRunStepOutcome = 'passed' | 'missed' | 'refused'

// A line walked several times keeps its worst outcome.
const STEP_SEVERITY: Readonly<Record<OntologyRunStepOutcome, number>> = { passed: 0, missed: 1, refused: 2 }

/** One line walked; both ends are definition ids. */
export interface OntologyRunStep {
  readonly sourceId: string
  readonly kind: string
  readonly targetId: string
  readonly outcome: OntologyRunStepOutcome
}

/**
 * A rule's three-valued conclusion as a line's outcome.
 * @param decision - the conclusion.
 * @returns `passed` for accept, `refused` for reject, `missed` for unknown.
 */
export function ontologyDecisionStepOutcome(decision: OntologyDecision): OntologyRunStepOutcome {
  if (decision.outcome === 'accept') return 'passed'
  return decision.outcome === 'reject' ? 'refused' : 'missed'
}

interface TracedLine {
  readonly sourceId: string
  readonly kind: string
  readonly targetId: string
  outcome: OntologyRunStepOutcome
}

function keepWorst(lines: Map<string, TracedLine>, sourceId: string, kind: string, targetId: string, outcome: OntologyRunStepOutcome): void {
  const lineKey = JSON.stringify([sourceId, kind, targetId])
  const previous = lines.get(lineKey)
  if (previous === undefined) lines.set(lineKey, { sourceId, kind, targetId, outcome })
  else if (STEP_SEVERITY[outcome] > STEP_SEVERITY[previous.outcome]) previous.outcome = outcome
}

function compareText(left: string, right: string): number {
  if (left === right) return 0
  return left < right ? -1 : 1
}

/**
 * The trace of one call; the subject and the objects the inputs reference
 * share it. `stoppedAt` is the definition the call stopped at when it did not
 * go through, and `missed` says that was data not fetched, not a refusal.
 */
export class OntologyRunTrace {
  private readonly lines = new Map<string, TracedLine>()
  private absent = false
  stoppedAt = ''
  missed = false

  /** Record one line walked. */
  add(sourceId: string, kind: OntologyEdgeKind, targetId: string, outcome: OntologyRunStepOutcome): void {
    keepWorst(this.lines, sourceId, kind, targetId, outcome)
  }

  /** Record a line that fetches: fetched, or not. */
  addRead(sourceId: string, kind: OntologyEdgeKind, targetId: string, read: { found: boolean }): void {
    this.add(sourceId, kind, targetId, read.found ? 'passed' : 'missed')
  }

  /** Record where the call stopped. A stop for data not fetched is not overwritten by a later one. */
  stop(nodeId: string, stopped: { missed: boolean }): void {
    if (this.missed) return
    this.stoppedAt = nodeId
    this.missed = stopped.missed
  }

  /** Record that the provider said the wanted object does not exist. */
  markAbsent(): void {
    this.absent = true
  }

  /**
   * Wrap one fetch. When it throws, the trace stops at this provider and the error is rethrown as it is.
   * @param providerId - the provider's asset id.
   * @param objectTypeId - the object type it serves.
   * @param fetch - the fetch.
   * @returns what the fetch returned.
   */
  async fetching<Fetched>(providerId: string, objectTypeId: string, fetch: () => Promise<Fetched>): Promise<Fetched> {
    try {
      return await fetch()
    } catch (thrown) {
      this.add(providerId, 'serves', objectTypeId, 'missed')
      this.stop(providerId, { missed: true })
      throw thrown
    }
  }

  /** Whether any line was walked. */
  get started(): boolean {
    return this.lines.size > 0
  }

  /**
   * The lines walked, sorted, without their order in time.
   * @param linkTargets - link id to the object type it points at: reading one object type over two links is one line in the graph, and one line here. When the wanted object does not exist, the rules and calculations behind it are unknown because of the number, which does not count as data not fetched.
   * @returns the steps.
   */
  steps(linkTargets: Readonly<Record<string, string>>): OntologyRunStep[] {
    const merged = new Map<string, TracedLine>()
    const subjectAbsent = this.subjectAbsent
    for (const line of this.lines.values()) {
      const outcome = subjectAbsent && line.outcome === 'missed' ? 'passed' : line.outcome
      keepWorst(merged, line.sourceId, line.kind, linkTargets[line.targetId] ?? line.targetId, outcome)
    }
    return [...merged.values()]
      .map(line => ({ ...line }))
      .sort((left, right) =>
        compareText(left.sourceId, right.sourceId) || compareText(left.kind, right.kind)
        || compareText(left.targetId, right.targetId) || compareText(left.outcome, right.outcome))
  }

  /** The provider said the wanted object does not exist, and every fetch itself worked. */
  get subjectAbsent(): boolean {
    return this.absent && ![...this.lines.values()].some(line => line.kind === 'serves' && line.outcome === 'missed')
  }
}
