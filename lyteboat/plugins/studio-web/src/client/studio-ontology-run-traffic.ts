/**
 * The run tab's arithmetic: when a period starts, how often a line was walked
 * and how smoothly, the text on the line, and the band's width.
 * @module @lyteboat/studio-web/client/studio-ontology-run-traffic
 */

import type {
  StudioOntologyRunAction, StudioOntologyRunEnding, StudioOntologyRunExecutionCounts, StudioOntologyRunLine, StudioOntologyRunQueryCounts, StudioOntologyRunSubmittedCounts,
  StudioOntologyRunsAnswer, StudioOntologyRunWalkCounts,
} from '@lyteboat/contracts/studio'
import { studioOntologyRoutePoint, type StudioOntologyBox, type StudioOntologyRoute } from './studio-ontology-graph-layout.ts'
import { studioOntologyLineId, type StudioOntologyGraphLine } from './studio-ontology-graph-scope.ts'

export type StudioOntologyRunPeriod = 'today' | 'week' | 'month'

export const STUDIO_ONTOLOGY_RUN_PERIODS: Array<{ period: StudioOntologyRunPeriod; label: string; days: number }> = [
  { period: 'today', label: '今天', days: 1 },
  { period: 'week', label: '7 天', days: 7 },
  { period: 'month', label: '30 天', days: 30 },
]

/** Midnight of the period's first day, in the reader's time zone. */
export function studioOntologyRunSince(period: StudioOntologyRunPeriod, now: Date): number {
  const days = STUDIO_ONTOLOGY_RUN_PERIODS.find(entry => entry.period === period)?.days ?? 1
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1 - days).getTime()
}

/** Today as hour and minute, yesterday with 「昨天」 before it, earlier as days ago. */
export function studioOntologyRunWhen(at: number, now: Date): string {
  const when = new Date(at)
  const midnight = (day: Date) => Date.UTC(day.getFullYear(), day.getMonth(), day.getDate())
  const daysAgo = (midnight(now) - midnight(when)) / 86_400_000
  if (daysAgo > 1) return `${daysAgo} 天前`
  const time = `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
  return daysAgo === 1 ? `昨天 ${time}` : time
}

interface StudioOntologyRunEndingEntry<Ending extends StudioOntologyRunEnding = StudioOntologyRunEnding> {
  ending: Ending
  label: string
  /** The class of the Studio badge. */
  badge: 'ok' | 'warn' | 'err'
  /** Not listed when there is none. */
  quiet?: boolean
}

export const STUDIO_ONTOLOGY_EXECUTION_ENDINGS: Array<StudioOntologyRunEndingEntry<keyof StudioOntologyRunExecutionCounts>> = [
  { ending: 'done', label: '办成', badge: 'ok' },
  { ending: 'refused', label: '被拒', badge: 'ok' },
  { ending: 'missed', label: '没取到数', badge: 'err' },
  { ending: 'waiting', label: '等确认', badge: 'warn' },
  { ending: 'failed', label: '失败', badge: 'err' },
  { ending: 'unknown', label: '结果不明', badge: 'err' },
  { ending: 'dropped', label: '没办', badge: 'ok', quiet: true },
]

export const STUDIO_ONTOLOGY_QUERY_ENDINGS: Array<StudioOntologyRunEndingEntry<keyof StudioOntologyRunQueryCounts>> = [
  { ending: 'answered', label: '查到', badge: 'ok' },
  { ending: 'not_found', label: '没找到', badge: 'ok' },
  { ending: 'forbidden', label: '没权限', badge: 'ok' },
  { ending: 'error', label: '出错', badge: 'err' },
]

export function studioOntologyRunEnding(ending: StudioOntologyRunEnding): StudioOntologyRunEndingEntry | undefined {
  return [...STUDIO_ONTOLOGY_EXECUTION_ENDINGS, ...STUDIO_ONTOLOGY_QUERY_ENDINGS].find(entry => entry.ending === ending)
}

/** What was walked on one line. Lines to a rule, to a gateway, and to data share it; the parts a line has no use for are 0. */
export interface StudioOntologyLineTraffic {
  execute: StudioOntologyRunWalkCounts
  query: StudioOntologyRunWalkCounts
  submitted: StudioOntologyRunSubmittedCounts
}

function addCounts<Key extends string>(into: Record<Key, number>, added: Record<Key, number>): void {
  for (const key of Object.keys(into) as Key[]) into[key] += added[key]
}

/** The executions of several actions added up; all zeros when there is no action. */
export function studioOntologyExecutionCounts(actions: StudioOntologyRunAction[]): StudioOntologyRunExecutionCounts {
  const total = { done: 0, refused: 0, missed: 0, waiting: 0, failed: 0, unknown: 0, dropped: 0 }
  for (const { counts } of actions) addCounts(total, counts)
  return total
}

/** `applies_to` and `links_to` say what belongs to what; nothing flows over them. */
const TRAVELLED_KINDS = new Set(['requires', 'submits_to', 'serves', 'reads'])
const FETCH_KINDS = new Set(['serves', 'reads'])

export type StudioOntologyRunLines = ReadonlyMap<string, StudioOntologyRunLine>

export function studioOntologyRunLines(runs: StudioOntologyRunsAnswer): StudioOntologyRunLines {
  return new Map(runs.lines.map(line => [studioOntologyLineId(line), line]))
}

/** The counts of one line of the graph; for a pile, the sum of the edges into it. Null when nothing walked it. */
export function studioOntologyLineTraffic(line: StudioOntologyGraphLine, runs: StudioOntologyRunLines): StudioOntologyLineTraffic | null {
  if (!TRAVELLED_KINDS.has(line.kind)) return null
  const traffic: StudioOntologyLineTraffic = {
    execute: { passed: 0, refused: 0, missed: 0 },
    query: { passed: 0, refused: 0, missed: 0 },
    submitted: { done: 0, waiting: 0, failed: 0, unknown: 0 },
  }
  for (const edgeId of line.edgeIds) {
    const run = runs.get(edgeId)
    if (!run) continue
    addCounts(traffic.execute, run.execute)
    addCounts(traffic.query, run.query)
    if (run.submitted) addCounts(traffic.submitted, run.submitted)
  }
  return studioOntologyTrafficTotal(traffic) > 0 ? traffic : null
}

export function studioOntologyCountTotal(counts: Record<string, number>): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0)
}

export function studioOntologyTrafficTotal({ execute, query, submitted }: StudioOntologyLineTraffic): number {
  return studioOntologyCountTotal(execute) + studioOntologyCountTotal(query) + studioOntologyCountTotal(submitted)
}

/** How many did not get through; done, passed, and fetched do not count. */
export function studioOntologyTrafficStuck({ execute, query, submitted }: StudioOntologyLineTraffic): number {
  return execute.refused + execute.missed + query.refused + query.missed + submitted.waiting + submitted.failed + submitted.unknown
}

/** `idle` is a line something could travel and nothing did in the period. */
export type StudioOntologyTrafficState = 'smooth' | 'slow' | 'broken' | 'idle'

export const STUDIO_ONTOLOGY_TRAFFIC_LEGEND: Array<{ state: StudioOntologyTrafficState; label: string }> = [
  { state: 'smooth', label: '畅通' },
  { state: 'slow', label: '不顺' },
  { state: 'broken', label: '出事' },
  { state: 'idle', label: '没走过' },
]

const SLOW_REFUSED_SHARE = 0.1

/** The parts that color a line, and the text on it. A missed fact counts on the data provider's line only: the rules behind it cannot judge because of it, and are not reported again. */
export function studioOntologyTrafficSigns(kind: string, traffic: StudioOntologyLineTraffic): { state: StudioOntologyTrafficState; text: string } {
  const { execute, query, submitted } = traffic
  const refused = execute.refused + query.refused
  const signs: Record<'slow' | 'broken', Array<[string, number]>> = {
    broken: [['没取到', kind === 'serves' ? execute.missed + query.missed : 0], ['失败', submitted.failed], ['不明', submitted.unknown]],
    slow: [['拒', refused >= studioOntologyTrafficTotal(traffic) * SLOW_REFUSED_SHARE ? refused : 0], ['等确认', submitted.waiting]],
  }
  for (const state of ['broken', 'slow'] as const) {
    const shown = signs[state].filter(([, count]) => count > 0)
    if (shown.length > 0) return { state, text: shown.map(([label, count]) => `${label} ${count}`).join('　') }
  }
  return { state: 'smooth', text: '' }
}

/** Three widths, by the line's share of the busiest line of its class. */
const BAND_WIDTHS = [{ from: 0.7, width: 11 }, { from: 0.5, width: 8 }]
const THINNEST_BAND = 5
const LABEL_HEIGHT = 20
/** The text first looks for a free spot along its own line, then above and below it. */
const LABEL_STOPS = [0.5, 0.4, 0.6, 0.3, 0.7]
const LABEL_SHIFTS = [-22, 22, -34, 34, -48, 48]

export interface StudioOntologyTrafficBand {
  line: StudioOntologyGraphLine
  path: string
  width: number
  state: StudioOntologyTrafficState
  /** Null on a smooth line and on an idle one, which have no text. */
  label: { text: string; x: number; y: number } | null
}

function labelWidth(text: string): number {
  let width = 30
  for (const char of text) width += (char.codePointAt(0) ?? 0) > 255 ? 11 : 7
  return width
}

function covers(a: StudioOntologyBox, b: StudioOntologyBox): boolean {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2
}

function placeLabel(route: StudioOntologyRoute, text: string, taken: StudioOntologyBox[]): StudioOntologyBox {
  const size = { width: labelWidth(text), height: LABEL_HEIGHT }
  const middle = studioOntologyRoutePoint(route, 0.5)
  const spots = [
    ...LABEL_STOPS.map(stop => studioOntologyRoutePoint(route, stop)),
    ...LABEL_SHIFTS.map(shift => ({ x: middle.x, y: middle.y + shift })),
  ].map(spot => ({ ...spot, ...size }))
  return spots.find(spot => !taken.some(box => covers(box, spot))) ?? { ...middle, ...size }
}

/** The idle lines come first, under the others, all at the thinnest. Lines executions walk and lines that fetch data are compared apart: queries far outnumber executions, and compared together every execution line would be the thinnest. */
export function studioOntologyTrafficBands(
  routes: StudioOntologyRoute[], boxes: ReadonlyMap<string, StudioOntologyBox>, runs: StudioOntologyRunLines,
): StudioOntologyTrafficBand[] {
  const idle = routes
    .filter(({ line }) => TRAVELLED_KINDS.has(line.kind) && studioOntologyLineTraffic(line, runs) === null)
    .map(({ line, path }): StudioOntologyTrafficBand => ({ line, path, width: THINNEST_BAND, state: 'idle', label: null }))
  const travelled = routes.flatMap(route => {
    const traffic = studioOntologyLineTraffic(route.line, runs)
    return traffic ? [{ route, traffic, total: studioOntologyTrafficTotal(traffic), fetches: FETCH_KINDS.has(route.line.kind) }] : []
  })
  const busiest = (fetches: boolean) => Math.max(...travelled.filter(entry => entry.fetches === fetches).map(({ total }) => total))
  const busiestFetch = busiest(true)
  const busiestStep = busiest(false)
  const taken = [...boxes.values()]
  const walked = travelled.map(({ route, traffic, total, fetches }): StudioOntologyTrafficBand => {
    const { state, text } = studioOntologyTrafficSigns(route.line.kind, traffic)
    let label: StudioOntologyTrafficBand['label'] = null
    if (text) {
      const spot = placeLabel(route, text, taken)
      taken.push(spot)
      label = { text, x: spot.x, y: spot.y }
    }
    const share = total / (fetches ? busiestFetch : busiestStep)
    return {
      line: route.line, path: route.path, state, label,
      width: BAND_WIDTHS.find(({ from }) => share >= from)?.width ?? THINNEST_BAND,
    }
  })
  return [...idle, ...walked]
}
