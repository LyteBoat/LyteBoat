/**
 * The run log as the ontology page's run tab counts it: every execution falls
 * under one ending, and every route a run took is counted on the lines of the
 * graph it walked. An execution's ending comes from the ledger's status now,
 * and from what its check found only where the ledger does not decide.
 * @module @lyteboat/studio-api/studio-ontology-runs
 */

import type { OntologyRunExecutionCount, OntologyRunPathEntry, OntologyRunRecentEntry, OntologyRunStore } from '@lyteboat/contracts/ontology'
import type {
  StudioOntologyRecentRun,
  StudioOntologyRunAction,
  StudioOntologyRunEnding,
  StudioOntologyRunExecutionCounts,
  StudioOntologyRunLine,
  StudioOntologyRunQueryCounts,
  StudioOntologyRunsAnswer,
  StudioOntologyRunStop,
  StudioOntologyRunWalkCounts,
} from '@lyteboat/contracts/studio'
import type { OntologyGraph } from '@lyteboat/ontology'

/** How many recent runs a listing returns. */
const STUDIO_ONTOLOGY_RECENT_RUN_LIMIT = 5

/** The answer of a Studio that keeps no run log. */
export const STUDIO_ONTOLOGY_RUNS_NOT_RECORDING: StudioOntologyRunsAnswer = {
  recording: false, actions: [], queries: { answered: 0, not_found: 0, forbidden: 0, error: 0 }, lines: [],
}

// The ledger statuses that decide the ending. A cancelled execution, an expired one, and one never submitted go by what the check found.
const ENDING_OF_STATUS: Readonly<Record<string, StudioOntologyRunEnding>> = {
  succeeded: 'done',
  failed: 'failed',
  pending_confirmation: 'waiting',
  uncertain: 'unknown',
  submitting: 'unknown',
  cancelled: 'dropped',
}
/** Handed to the gateway and not done yet. */
const STUCK_STATUSES: readonly string[] = ['failed', 'uncertain', 'submitting', 'pending_confirmation']
const QUERY_ENDINGS: readonly string[] = ['answered', 'not_found', 'forbidden', 'error']

/**
 * The ending of one execution.
 * @param status - the ledger's status now: `''` when it was never submitted, `null` when the ledger row is gone and nothing says how it went.
 * @param checkOutcome - what its check found.
 * @returns the ending.
 */
export function studioOntologyExecutionEnding(status: string | null, checkOutcome: string): StudioOntologyRunEnding {
  if (status === null) return 'unknown'
  const decided = ENDING_OF_STATUS[status]
  if (decided !== undefined) return decided
  if (checkOutcome === 'refused') return 'refused'
  if (checkOutcome === 'missed') return 'missed'
  return 'dropped'
}

/** One line of the graph. */
interface StudioOntologyRunLineKey {
  source: string
  kind: string
  target: string
}

type PathStep = readonly [source: string, kind: string, target: string, outcome: string]

function pathStepsOf(path: OntologyRunPathEntry): PathStep[] {
  // The store wrote the steps itself, each `[sourceId, kind, targetId, outcome]`.
  return JSON.parse(path.stepsJson) as PathStep[]
}

/** The path of a key. The store writes a path before the run that takes it, so every key counted has one. */
function pathOf(paths: ReadonlyMap<string, OntologyRunPathEntry>, pathKey: string): OntologyRunPathEntry {
  const path = paths.get(pathKey)
  if (path === undefined) throw new Error(`studio-api: the ontology run log counts a run on path ${pathKey}, which it does not list`)
  return path
}

/** The lines counted so far; a line starts at zero the first time a step names it. */
class RunLines {
  private readonly lines = new Map<string, StudioOntologyRunLine>()

  of(source: string, kind: string, target: string): StudioOntologyRunLine {
    const lineKey = JSON.stringify([source, kind, target])
    const known = this.lines.get(lineKey)
    if (known !== undefined) return known
    const line: StudioOntologyRunLine = { source, kind, target, execute: { passed: 0, refused: 0, missed: 0 }, query: { passed: 0, refused: 0, missed: 0 }, submitted: null }
    this.lines.set(lineKey, line)
    return line
  }

  /** Sorted by source, kind, and target. */
  sorted(): StudioOntologyRunLine[] {
    const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0
    return [...this.lines.values()].sort((a, b) => compare(a.source, b.source) || compare(a.kind, b.kind) || compare(a.target, b.target))
  }
}

function addWalk(walk: StudioOntologyRunWalkCounts, outcome: string, count: number): void {
  if (outcome === 'passed') walk.passed += count
  else if (outcome === 'refused') walk.refused += count
  else walk.missed += count
}

function stopCountsOf(counts: ReadonlyMap<string, number>): StudioOntologyRunStop[] {
  return [...counts].sort(([nodeA, countA], [nodeB, countB]) => countB - countA || (nodeA < nodeB ? -1 : 1)).map(([node, count]) => ({ node, count }))
}

function actionsOf(executions: readonly OntologyRunExecutionCount[], paths: ReadonlyMap<string, OntologyRunPathEntry>): StudioOntologyRunAction[] {
  const actions = new Map<string, { counts: StudioOntologyRunExecutionCounts; refusedBy: Map<string, number> }>()
  for (const execution of executions) {
    const path = pathOf(paths, execution.pathKey)
    const action = actions.get(path.entryId) ?? { counts: { done: 0, refused: 0, missed: 0, waiting: 0, failed: 0, unknown: 0, dropped: 0 }, refusedBy: new Map<string, number>() }
    actions.set(path.entryId, action)
    const ending = studioOntologyExecutionEnding(execution.status, path.checkOutcome)
    // An execution never ends as a query does.
    action.counts[ending as keyof StudioOntologyRunExecutionCounts] += execution.count
    if (ending === 'refused') action.refusedBy.set(path.stoppedAt, (action.refusedBy.get(path.stoppedAt) ?? 0) + execution.count)
  }
  return [...actions].sort(([a], [b]) => a < b ? -1 : 1).map(([action, { counts, refusedBy }]) => ({ action, counts, refusedBy: stopCountsOf(refusedBy) }))
}

function queriesOf(queries: Readonly<Record<string, number>>, paths: ReadonlyMap<string, OntologyRunPathEntry>): StudioOntologyRunQueryCounts {
  const counts: StudioOntologyRunQueryCounts = { answered: 0, not_found: 0, forbidden: 0, error: 0 }
  for (const [pathKey, count] of Object.entries(queries)) {
    const { checkOutcome } = pathOf(paths, pathKey)
    if (QUERY_ENDINGS.includes(checkOutcome)) counts[checkOutcome as keyof StudioOntologyRunQueryCounts] += count
  }
  return counts
}

async function pathsOf(store: OntologyRunStore, domain: string): Promise<Map<string, OntologyRunPathEntry>> {
  return new Map((await store.listPaths(domain)).map(path => [path.pathKey, path]))
}

/**
 * Count one domain's executions and queries.
 * @param store - the run log.
 * @param graph - the compiled graph, for the lines from an action to its gateway.
 * @param domain - the domain.
 * @param since - epoch ms; runs before it are left out.
 * @returns the counts by action, by query ending, and by line.
 */
export async function studioOntologyRuns(store: OntologyRunStore, graph: OntologyGraph, domain: string, since: number): Promise<StudioOntologyRunsAnswer> {
  const executions = await store.countExecutions(domain, since)
  const queries = await store.countQueries(domain, since)
  // A path is written before the run that takes it, so reading the paths last finds every one counted.
  const paths = await pathsOf(store, domain)
  const lines = new RunLines()
  for (const execution of executions) {
    for (const [source, kind, target, outcome] of pathStepsOf(pathOf(paths, execution.pathKey))) addWalk(lines.of(source, kind, target).execute, outcome, execution.count)
  }
  for (const [pathKey, count] of Object.entries(queries)) {
    for (const [source, kind, target, outcome] of pathStepsOf(pathOf(paths, pathKey))) addWalk(lines.of(source, kind, target).query, outcome, count)
  }
  const actions = actionsOf(executions, paths)
  for (const { action, counts: { done, waiting, failed, unknown } } of actions) {
    if (done + waiting + failed + unknown === 0) continue
    for (const edge of graph.outgoingEdges(action, ['submits_to'])) lines.of(edge.sourceId, edge.kind, edge.targetId).submitted = { done, waiting, failed, unknown }
  }
  return { recording: true, actions, queries: queriesOf(queries, paths), lines: lines.sorted() }
}

/** The reason a run did not get through: the blamed definition's own when it has one, otherwise the sentence the user was told. */
function reasonOf(reasonsJson: string, blamed: string): string {
  // The engine wrote the reasons itself, each `[nodeId, reason]`.
  const reasons = JSON.parse(reasonsJson) as (readonly [node: string, reason: string])[]
  return (reasons.find(([node]) => node === blamed) ?? reasons[0])?.[1] ?? ''
}

/** `blamed` is one end of the line being read: a run several rules refused shows that rule's own reason. */
function recentRunOf(entry: OntologyRunRecentEntry, paths: ReadonlyMap<string, OntologyRunPathEntry>, blamed = ''): StudioOntologyRecentRun {
  const { run } = entry
  const path = pathOf(paths, run.pathKey)
  // A query's check outcome is its ending.
  const ending = run.source === 'execute' ? studioOntologyExecutionEnding(entry.status, path.checkOutcome) : path.checkOutcome as StudioOntologyRunEnding
  return {
    runId: run.runId,
    source: run.source,
    target: path.entryId,
    subjectId: run.subjectId,
    ending,
    stoppedAt: path.stoppedAt,
    // A done execution may still carry a note in the ledger ("continued an earlier attempt"), which is no reason for a failure.
    reason: ending === 'done' ? '' : entry.error === '' ? reasonOf(run.reasonsJson, blamed) : entry.error,
    at: run.createdAt,
  }
}

/**
 * One action's latest executions, whatever their ending.
 * @param store - the run log.
 * @param domain - the action's domain.
 * @param since - epoch ms.
 * @param action - the action's node id.
 * @returns the executions, newest first.
 */
export async function studioOntologyRecentActionRuns(store: OntologyRunStore, domain: string, since: number, action: string): Promise<StudioOntologyRecentRun[]> {
  const paths = new Map([...await pathsOf(store, domain)].filter(([, path]) => path.entryId === action))
  const recent = await store.listRecentExecutions({ domain, since, pathKeys: [...paths.keys()], limit: STUDIO_ONTOLOGY_RECENT_RUN_LIMIT })
  return recent.map(entry => recentRunOf(entry, paths))
}

/**
 * The latest runs that did not get through one line, executions and queries together.
 * @param store - the run log.
 * @param domain - the line's domain.
 * @param since - epoch ms.
 * @param line - the line; on a line to a gateway, the executions handed over and not done.
 * @returns the runs, newest first.
 */
export async function studioOntologyRecentLineRuns(store: OntologyRunStore, domain: string, since: number, line: StudioOntologyRunLineKey): Promise<StudioOntologyRecentRun[]> {
  const paths = await pathsOf(store, domain)
  const limit = STUDIO_ONTOLOGY_RECENT_RUN_LIMIT
  let recent: OntologyRunRecentEntry[]
  if (line.kind === 'submits_to') {
    const pathKeys = [...paths].filter(([, path]) => path.entryId === line.source).map(([pathKey]) => pathKey)
    recent = await store.listRecentExecutions({ domain, since, pathKeys, limit, statuses: STUCK_STATUSES })
  } else {
    const pathKeys = [...paths]
      .filter(([, path]) => pathStepsOf(path).some(([source, kind, target, outcome]) => source === line.source && kind === line.kind && target === line.target && outcome !== 'passed'))
      .map(([pathKey]) => pathKey)
    recent = [...await store.listRecentExecutions({ domain, since, pathKeys, limit }), ...await store.listRecentQueries({ domain, since, pathKeys, limit })]
      .sort((a, b) => b.run.createdAt - a.run.createdAt)
  }
  return recent.slice(0, limit).map(entry => recentRunOf(entry, paths, line.target))
}
