/**
 * The run log's recorder: every validation, submit, confirmation, and query
 * is appended as one row. The row is written in the background, so a slow or
 * failing store neither delays nor fails the call it records.
 * @module @lyteboat/ontology/ontology-run-recorder
 */

import { createHash, randomUUID } from 'node:crypto'
import type {
  OntologyRunCheckOutcome,
  OntologyRunEntry,
  OntologyRunEvent,
  OntologyRunPathEntry,
  OntologyRunSource,
  OntologyRunStore,
} from '@lyteboat/contracts/ontology'
import { ONTOLOGY_NODE_KIND_LINK } from './ontology-graph.ts'
import type { OntologyGraph } from './ontology-graph.ts'
import { OntologyRunTrace } from './ontology-run-trace.ts'

const STOPPED_OUTCOMES: ReadonlySet<OntologyRunCheckOutcome> = new Set(['refused', 'missed', 'forbidden', 'error'])
// The store's column length. The subject id is what the user wrote, which may be a long sentence.
const SUBJECT_ID_MAX_LENGTH = 255

/** Where the recorder reports a row it could not write. */
export interface OntologyRunRecorderLog {
  warn(message: string): void
}

/**
 * What one call leaves in the run log, filled in while the call runs and
 * written as one row when it ends. An empty `outcome` means nothing was
 * checked: a call with neither a ledger id nor an outcome writes no row.
 * `applied`: the call changed the execution ledger. `reasons`: why the call
 * did not go through, each `[the definition it stopped at, the sentence]`,
 * the one the user is told first.
 */
export class OntologyRunCall {
  entryId: string
  subjectId: string
  sessionId: string
  outcome: OntologyRunCheckOutcome = ''
  executionId = ''
  applied = false
  reasons: [stoppedAt: string, reason: string][] = []
  readonly trace = new OntologyRunTrace()

  constructor(readonly source: OntologyRunSource, readonly event: OntologyRunEvent, entryId = '', subjectId = '', sessionId = '') {
    this.entryId = entryId
    this.subjectId = subjectId
    this.sessionId = sessionId
  }

  /** Where the call stopped; empty when it went through. A call that did not go through always names a place: the entry itself when the engine named none. */
  get stoppedAt(): string {
    if (!STOPPED_OUTCOMES.has(this.outcome)) return ''
    return this.trace.stoppedAt !== '' ? this.trace.stoppedAt : this.entryId
  }
}

function hashOf(parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex').slice(0, 32)
}

/** One session doing one action to one object shares a key; a query shares none. */
function attemptKeyOf(call: OntologyRunCall): string {
  return call.source === 'execute' ? hashOf([call.sessionId, call.entryId, call.subjectId]) : ''
}

/** The recorder of one agent's runs. Without a store it writes nothing. */
export class OntologyRunRecorder {
  private readonly linkTargets: Record<string, string> = {}
  private readonly writing = new Set<Promise<void>>()

  /**
   * @param graph - the compiled graph the runs walk.
   * @param agentId - the agent the runs belong to.
   * @param store - the run log; absent, nothing is written.
   * @param log - where a failed write is reported.
   */
  constructor(
    private readonly graph: OntologyGraph,
    private readonly agentId = '',
    private readonly store?: OntologyRunStore,
    private readonly log?: OntologyRunRecorderLog,
  ) {
    for (const link of graph.nodesOf([ONTOLOGY_NODE_KIND_LINK])) {
      const target = link.detail['target']
      if (typeof target === 'string') this.linkTargets[link.nodeId] = target
    }
  }

  /**
   * Run one call and append its row, whether it returns or throws; an error
   * is rethrown as thrown. A check or a query that broke off after it began
   * fetching counts as not fetched; one that had not begun leaves nothing.
   * @param call - what the call records; `work` fills it in.
   * @param work - the call itself.
   * @returns what `work` returned.
   */
  async recording<Returned>(call: OntologyRunCall, work: (call: OntologyRunCall) => Promise<Returned>): Promise<Returned> {
    try {
      return await work(call)
    } catch (error) {
      if (call.outcome === '' && call.trace.started) {
        call.outcome = call.source === 'execute' ? 'missed' : 'error'
        call.reasons = [[call.stoppedAt, `中途断了：${error instanceof Error ? error.name : typeof error}`]]
      }
      throw error
    } finally {
      this.appendLater(call)
    }
  }

  /** Wait for the rows still being written; call it before the process exits. */
  async drain(): Promise<void> {
    await Promise.all(this.writing)
  }

  private appendLater(call: OntologyRunCall): void {
    const entry = this.graph.node(call.entryId)
    if (this.store === undefined || entry === undefined) return
    if (call.executionId === '' && call.outcome === '') return
    const path = this.pathEntryOf(call, entry.domain)
    const run: OntologyRunEntry = {
      agentId: this.agentId,
      runId: randomUUID().replaceAll('-', ''),
      source: call.source,
      event: call.event,
      executionId: call.executionId,
      applied: call.applied,
      domain: entry.domain,
      subjectId: call.subjectId.slice(0, SUBJECT_ID_MAX_LENGTH),
      attemptKey: attemptKeyOf(call),
      pathKey: path.pathKey,
      reasonsJson: JSON.stringify(call.reasons),
      graphVersion: this.graph.versionId,
      sessionId: call.sessionId,
      createdAt: Date.now(),
    }
    const written = this.append(this.store, run, path)
    this.writing.add(written)
    void written.finally(() => this.writing.delete(written))
  }

  private async append(store: OntologyRunStore, run: OntologyRunEntry, path: OntologyRunPathEntry): Promise<void> {
    try {
      await store.appendRun(run, path)
    } catch (error) {
      // Only the error's class: its message may hold a business id.
      this.log?.warn(`lyteboat ontology: a run of agent ${run.agentId} was not recorded: ${error instanceof Error ? error.name : typeof error}`)
    }
  }

  /** The route this call took. Its key hashes its content, so the same lines with the same outcome are one path. */
  private pathEntryOf(call: OntologyRunCall, domain: string): OntologyRunPathEntry {
    const stepsJson = JSON.stringify(call.trace.steps(this.linkTargets).map(step => [step.sourceId, step.kind, step.targetId, step.outcome]))
    const content = { domain, entryId: call.entryId, checkOutcome: call.outcome, stoppedAt: call.stoppedAt, stepsJson }
    return { pathKey: hashOf([domain, call.entryId, call.outcome, call.stoppedAt, stepsJson]), ...content }
  }
}
