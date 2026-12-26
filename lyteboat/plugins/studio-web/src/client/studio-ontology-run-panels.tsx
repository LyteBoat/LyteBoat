/**
 * What the run tab shows besides the graph: the period and the legend at the
 * top left, the whole domain's counts at the top right, and one action's or
 * one line's counts in the right column.
 * @module @lyteboat/studio-web/client/studio-ontology-run-panels
 */

import type { ReactNode } from 'react'
import type { StudioOntologyPageNode, StudioOntologyRunExecutionCounts, StudioOntologyRunsAnswer, StudioOntologyRunStop, StudioOntologyRunWalkCounts } from '@lyteboat/contracts/studio'
import type { StudioOntologyRecentScope } from './studio-api-client.ts'
import { ChevronRightIcon } from './studio-icons.tsx'
import { StudioOntologyDetailSection } from './studio-ontology-detail-panel.tsx'
import { studioOntologyLineId, type StudioOntologyGraphLine, type StudioOntologyIndex } from './studio-ontology-graph-scope.ts'
import { StudioOntologyKindName } from './studio-ontology-kind-icon.tsx'
import {
  STUDIO_ONTOLOGY_EXECUTION_ENDINGS, STUDIO_ONTOLOGY_QUERY_ENDINGS, STUDIO_ONTOLOGY_RUN_PERIODS, STUDIO_ONTOLOGY_TRAFFIC_LEGEND, studioOntologyCountTotal,
  studioOntologyExecutionCounts, studioOntologyLineTraffic, studioOntologyRunEnding, studioOntologyRunWhen, studioOntologyTrafficStuck, studioOntologyTrafficTotal, type StudioOntologyLineTraffic,
  type StudioOntologyRunLines, type StudioOntologyRunPeriod,
} from './studio-ontology-run-traffic.ts'
import { studioOntologyEdgeLabel, studioOntologyKindLabel } from './studio-ontology-vocabulary.ts'
import { useRecentStudioOntologyRuns, type StudioOntologyRunsLoad } from './studio-ontology-run-loading.ts'

type StudioOntologyRunsLoaded = NonNullable<StudioOntologyRunsLoad['loaded']>

export function StudioOntologyRunToolbar({ period, onPeriod }: { period: StudioOntologyRunPeriod; onPeriod: (period: StudioOntologyRunPeriod) => void }) {
  return (
    <>
      <div aria-label="时间" className="segmented" role="group">
        {STUDIO_ONTOLOGY_RUN_PERIODS.map(entry => (
          <button
            aria-pressed={entry.period === period} className="segmented-option" key={entry.period}
            onClick={() => onPeriod(entry.period)} type="button"
          >
            {entry.label}
          </button>
        ))}
      </div>
      <div className="ontology-legend">
        {STUDIO_ONTOLOGY_TRAFFIC_LEGEND.map(({ state, label }) => (
          <span key={state}>
            <svg aria-hidden="true" className={`ontology-band ontology-band-${state}`} viewBox="0 0 24 8">
              <path className="ontology-band-road" d="M3 4h18" strokeWidth="6" />
            </svg>
            {label}
          </span>
        ))}
      </div>
    </>
  )
}

interface StudioOntologyRunPanelProps {
  name: string
  title: string
  kind?: ReactNode
  period: StudioOntologyRunPeriod
  children: ReactNode
}

function StudioOntologyRunPanel({ name, title, kind, period, children }: StudioOntologyRunPanelProps) {
  return (
    <aside aria-label={name} className="ontology-detail">
      <div className="ontology-detail-head">
        <h2>{title}</h2>
        {kind}
      </div>
      <div className="ontology-sub">{STUDIO_ONTOLOGY_RUN_PERIODS.find(entry => entry.period === period)?.label}</div>
      {children}
    </aside>
  )
}

/** At the graph's top right while no definition is selected: the domain's executions and queries, zeros left out. */
export function StudioOntologyDomainRunSummary({ view }: { view: StudioOntologyRunsAnswer }) {
  const executions = studioOntologyExecutionCounts(view.actions)
  return (
    <>
      <StudioOntologySummaryRow
        counts={STUDIO_ONTOLOGY_EXECUTION_ENDINGS.map(({ ending, label }) => ({ label, count: executions[ending] }))} title="办理"
      />
      <StudioOntologySummaryRow
        counts={STUDIO_ONTOLOGY_QUERY_ENDINGS.map(({ ending, label }) => ({ label, count: view.queries[ending] }))} title="查询"
      />
    </>
  )
}

function StudioOntologySummaryRow({ title, counts }: { title: string; counts: Array<{ label: string; count: number }> }) {
  return (
    <div className="ontology-run-summary-row">
      <strong>{title} <span className="ontology-mono">{counts.reduce((sum, { count }) => sum + count, 0)}</span></strong>
      {counts.filter(({ count }) => count > 0).map(({ label, count }) => (
        <span key={label}>{label} <span className="ontology-mono">{count}</span></span>
      ))}
    </div>
  )
}

interface StudioOntologyActionRunPanelProps {
  index: StudioOntologyIndex
  node: StudioOntologyPageNode
  loaded: StudioOntologyRunsLoaded
  period: StudioOntologyRunPeriod
  onSelect: (nodeId: string) => void
}

export function StudioOntologyActionRunPanel({ index, node, loaded, period, onSelect }: StudioOntologyActionRunPanelProps) {
  const own = loaded.view.actions.filter(({ action }) => action === node.id)
  const counts = studioOntologyExecutionCounts(own)
  const total = studioOntologyCountTotal(counts)
  return (
    <StudioOntologyRunPanel kind={<StudioOntologyKindName className="ontology-sub" node={node} />} name="动作的办理" period={period} title={node.label}>
      <StudioOntologyExecutionCounts counts={counts} />
      <StudioOntologyStops index={index} onSelect={onSelect} stops={own.flatMap(action => action.refusedBy)} title="拒在哪" />
      {total > 0 && <StudioOntologyRecentRuns count={total} index={index} loaded={loaded} scope={{ action: node.id }} title="最近的办理" />}
    </StudioOntologyRunPanel>
  )
}

/** The parts the walks over one kind of line divide into. */
const WALK_WORDS: Record<string, { verb: string; rows: Array<[keyof StudioOntologyRunWalkCounts, string]> }> = {
  requires: { verb: '判', rows: [['passed', '过'], ['refused', '拒'], ['missed', '没判出来']] },
  serves: { verb: '取数', rows: [['passed', '取到'], ['missed', '没取到']] },
  reads: { verb: '读', rows: [['passed', '读到'], ['missed', '没读到']] },
}

const SUBMITTED_ENDINGS = ['done', 'waiting', 'failed', 'unknown'] as const

interface StudioOntologyLineRunPanelProps {
  index: StudioOntologyIndex
  line: StudioOntologyGraphLine
  runs: StudioOntologyRunLines
  loaded: StudioOntologyRunsLoaded
  period: StudioOntologyRunPeriod
  onSelect: (nodeId: string) => void
}

export function StudioOntologyLineRunPanel({ index, line, runs, loaded, period, onSelect }: StudioOntologyLineRunPanelProps) {
  const traffic = studioOntologyLineTraffic(line, runs)
  const edges = [...index.outgoing.values()].flat().filter(edge => line.edgeIds.includes(studioOntologyLineId(edge)))
  const stuck = traffic ? studioOntologyTrafficStuck(traffic) : 0
  const [only] = edges
  const title = [edges.map(edge => edge.source), edges.map(edge => edge.target)].map(ids => endName(index, ids)).join(' → ')
  return (
    <StudioOntologyRunPanel kind={<span className="ontology-sub">{studioOntologyEdgeLabel(line.kind)}</span>} name="线的运行" period={period} title={title}>
      {traffic ? <StudioOntologyLineCounts kind={line.kind} traffic={traffic} /> : <div className="ontology-detail-section">没有走过</div>}
      {line.edgeIds.length > 1 && <StudioOntologyPiledEdges edges={edges} index={index} line={line} onSelect={onSelect} runs={runs} />}
      {only !== undefined && line.edgeIds.length === 1 && stuck > 0 && (
        <StudioOntologyRecentRuns
          count={stuck} index={index} loaded={loaded} title="最近没走通的"
          scope={{ source: only.source, kind: only.kind, target: only.target }}
        />
      )}
    </StudioOntologyRunPanel>
  )
}

/** One end of a line: a definition by its name, a pile by how many of what. */
function endName(index: StudioOntologyIndex, ids: string[]): string {
  const [first = '', ...others] = [...new Set(ids)]
  const node = index.nodes.get(first)
  return others.length > 0 ? `${others.length + 1} 条${studioOntologyKindLabel(node?.kind ?? '')}` : node?.label ?? first
}

function StudioOntologyLineCounts({ kind, traffic: { execute, query, submitted } }: { kind: string; traffic: StudioOntologyLineTraffic }) {
  const words = WALK_WORDS[kind]
  if (!words) {
    return (
      <StudioOntologyDetailSection count={studioOntologyCountTotal(submitted)} title="过了规则的">
        {SUBMITTED_ENDINGS.map(ending => <StudioOntologyCountRow count={submitted[ending]} key={ending} label={studioOntologyRunEnding(ending)?.label ?? ending} />)}
      </StudioOntologyDetailSection>
    )
  }
  return [{ who: '办理', walks: execute }, { who: '查询', walks: query }].map(({ who, walks }) => studioOntologyCountTotal(walks) > 0 && (
    <StudioOntologyDetailSection count={studioOntologyCountTotal(walks)} key={who} title={`${who}时${words.verb}`}>
      {words.rows.map(([outcome, label]) => <StudioOntologyCountRow count={walks[outcome]} key={outcome} label={label} />)}
    </StudioOntologyDetailSection>
  ))
}

interface StudioOntologyPiledEdgesProps {
  index: StudioOntologyIndex
  line: StudioOntologyGraphLine
  edges: Array<{ source: string; kind: string; target: string }>
  runs: StudioOntologyRunLines
  onSelect: (nodeId: string) => void
}

/** A line to a pile, divided by definition: how often each was walked, the ones with more that did not get through first. */
function StudioOntologyPiledEdges({ index, line, edges, runs, onSelect }: StudioOntologyPiledEdgesProps) {
  const piledEnd = index.nodes.has(line.source) ? 'target' : 'source'
  const rows = edges.flatMap(edge => {
    const edgeId = studioOntologyLineId(edge)
    const traffic = studioOntologyLineTraffic({ ...line, id: edgeId, edgeIds: [edgeId] }, runs)
    return traffic ? [{ edgeId, node: edge[piledEnd], count: studioOntologyTrafficTotal(traffic), stuck: studioOntologyTrafficStuck(traffic) }] : []
  }).sort((a, b) => b.stuck - a.stuck || b.count - a.count)
  return (
    <StudioOntologyDetailSection count={rows.length} title="分到每条">
      {rows.map(({ edgeId, node, count, stuck }) => (
        <StudioOntologyStopRow index={index} key={edgeId} nodeId={node} onSelect={onSelect} tail={stuck > 0 ? `${count}，没走通 ${stuck}` : String(count)} />
      ))}
    </StudioOntologyDetailSection>
  )
}

interface StudioOntologyStopsProps {
  index: StudioOntologyIndex
  title: string
  stops: StudioOntologyRunStop[]
  onSelect: (nodeId: string) => void
}

function StudioOntologyStops({ index, title, stops, onSelect }: StudioOntologyStopsProps) {
  if (stops.length === 0) return null
  return (
    <StudioOntologyDetailSection count={stops.reduce((sum, { count }) => sum + count, 0)} title={title}>
      {stops.map(({ node, count }) => <StudioOntologyStopRow index={index} key={node} nodeId={node} onSelect={onSelect} tail={String(count)} />)}
    </StudioOntologyDetailSection>
  )
}

interface StudioOntologyStopRowProps {
  index: StudioOntologyIndex
  nodeId: string
  tail: string
  onSelect: (nodeId: string) => void
}

function StudioOntologyStopRow({ index, nodeId, tail, onSelect }: StudioOntologyStopRowProps) {
  const node = index.nodes.get(nodeId)
  // A definition that existed when the run was logged and was deleted from the ontology since: its id is shown and cannot be opened.
  if (!node) return <StudioOntologyCountRow count={tail} label={nodeId} />
  return (
    <button className="ontology-detail-row" onClick={() => onSelect(nodeId)} type="button">
      <StudioOntologyKindName className="ontology-detail-kind" node={node} />
      <span className="ontology-detail-name" title={node.label}>{node.label}</span>
      <span className="ontology-mono ontology-dim">{tail}</span>
      <ChevronRightIcon />
    </button>
  )
}

function StudioOntologyExecutionCounts({ counts }: { counts: StudioOntologyRunExecutionCounts }) {
  return (
    <StudioOntologyDetailSection count={studioOntologyCountTotal(counts)} title="办理">
      {STUDIO_ONTOLOGY_EXECUTION_ENDINGS.filter(({ ending, quiet }) => !quiet || counts[ending] > 0).map(({ ending, label }) => (
        <StudioOntologyCountRow count={counts[ending]} key={ending} label={label} />
      ))}
    </StudioOntologyDetailSection>
  )
}

function StudioOntologyCountRow({ label, count }: { label: string; count: number | string }) {
  return (
    <div className="ontology-detail-row">
      <span className="ontology-detail-name">{label}</span>
      <span className="ontology-mono ontology-dim">{count}</span>
    </div>
  )
}

interface StudioOntologyRecentRunsProps {
  index: StudioOntologyIndex
  title: string
  /** How many there are in all; only the latest few are listed. */
  count: number
  loaded: StudioOntologyRunsLoaded
  scope: StudioOntologyRecentScope
}

function StudioOntologyRecentRuns({ index, title, count, loaded, scope }: StudioOntologyRecentRunsProps) {
  const { runs, failed } = useRecentStudioOntologyRuns(loaded, scope)
  const now = new Date()
  return (
    <StudioOntologyDetailSection count={count} title={title}>
      {failed && <div className="ontology-sub" role="alert">没载入</div>}
      {runs?.map(run => {
        const ending = studioOntologyRunEnding(run.ending)
        return (
          <div className="ontology-run-row" key={run.runId}>
            <span className="ontology-run-when">{studioOntologyRunWhen(run.at, now)}</span>
            <div className="ontology-detail-name">
              <div>{'action' in scope ? '' : `${run.source === 'execute' ? '' : '查 '}${index.nodes.get(run.target)?.label ?? run.target} `}<span className="ontology-mono">{run.subjectId}</span></div>
              {run.reason && <div className="ontology-sub">{run.reason}</div>}
            </div>
            <span className={`badge ${ending?.badge ?? 'ok'}`}>{ending?.label ?? run.ending}</span>
          </div>
        )
      })}
    </StudioOntologyDetailSection>
  )
}
