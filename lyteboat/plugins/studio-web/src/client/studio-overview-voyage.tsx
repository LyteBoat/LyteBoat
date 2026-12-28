/**
 * The upper half of the overview. The hills together are 山海图 and only
 * carry its title; the pages are ports on the river that winds between them.
 * Three drawings on top of each other: far hills, river and ports; everything
 * that moves; the near hills the boat disappears behind. The stretch in front
 * of a port takes the color of the issues waiting to get into it: slower
 * water while some still move on, standing dots while none does.
 * @module @lyteboat/studio-web/client/studio-overview-voyage
 */

import { useId, useLayoutEffect, useMemo, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { StudioFlowStreaks } from './studio-drawing-flow-streaks.tsx'
import { StudioHillGradients, StudioHills } from './studio-drawing-hills.tsx'
import { studioDrawingTextWidth } from './studio-drawing-text.ts'
import { studioFlywheelBacklogTone, type StudioFlywheelBacklog, type StudioFlywheelBacklogTone } from './studio-flywheel-score-overview.ts'
import { LyteboatMarkIcon } from './studio-icons.tsx'
import type { StudioOverviewFigure } from './studio-overview-evals-summary.ts'
import {
  STUDIO_VOYAGE_HEIGHT,
  studioBoatKeyframes,
  studioVoyagePath,
  studioVoyagePoint,
  studioVoyagePortPlace,
  studioVoyageRiver,
  studioVoyageShare,
  studioVoyageStretches,
  studioVoyageX,
  type StudioVoyagePortId,
  type StudioVoyageRiver,
  type StudioVoyageStretch,
} from './studio-overview-voyage-geometry.ts'
import { studioVoyageHills } from './studio-overview-voyage-hills.ts'

/** Seconds the boat takes from one end of the river to the other. */
const LAP_S = 36
/** Share of the river already behind the boat when the page opens. */
const LAP_START = 0.3
/** A port lights slightly before the boat is level with it. */
const FLASH_LEAD = 0.02
const BOAT_SIZE = 32 * 1.7
const WAKE_DOTS = 6
const WAKE_GAP_S = 0.32
const MAX_QUEUE_DOTS = 9
const QUEUE_GAP_PX = 12.2
const QUEUE_HIT_HEIGHT = 32
const FLOW = { clear: { gap: 130, speed: 70, length: 14 }, slow: { gap: 100, speed: 26, length: 8 } }
/** Where the issues waiting for a port line up, as shares of the river in the 1440 drawing. The port of 飞轮 carries its number itself, so only the evals' queue writes one, ending short of the near hill. */
const QUEUE_PLACES: Readonly<Partial<Record<StudioVoyagePortId, { share: number; textEnd?: { x: number; dy: number } }>>> = {
  flywheel: { share: 0.665 },
  evals: { share: 0.904, textEnd: { x: 1272, dy: 32 } },
}

/** The title's seal lines up with the page margin, whatever the width. */
const TITLE_X = 32

type StudioVoyageStyle = CSSProperties & { '--overview-lap': string }
const SCENE_STYLE: StudioVoyageStyle = { '--overview-lap': `${String(LAP_S)}s` }

/** A port as the page describes it. */
export interface StudioOverviewPort {
  id: StudioVoyagePortId
  label: string
  to: string
  /** Empty while loading. */
  figures: readonly StudioOverviewFigure[]
}

/** A stretch of the river with the color of what waits at its end. */
interface VoyageTonedStretch extends StudioVoyageStretch {
  tone: StudioFlywheelBacklogTone
}

/** What waits on a colored stretch: one dot per stuck issue, and the number written near them. */
interface VoyageQueue {
  portId: StudioVoyagePortId
  tone: StudioFlywheelBacklogTone
  text: { value: string; to: string; x: number; y: number } | null
  dots: { x: number; y: number }[]
}

function backlogInto(backlogs: readonly StudioFlywheelBacklog[], portId: StudioVoyagePortId): StudioFlywheelBacklog | undefined {
  return backlogs.find(backlog => backlog.into === portId)
}

/** Each stretch belongs to the port it leads to. The first port is reached behind the hills, so the river's two ends are both its stretch. */
function tonedStretches(stretches: readonly StudioVoyageStretch[], portIds: readonly StudioVoyagePortId[], backlogs: readonly StudioFlywheelBacklog[]): VoyageTonedStretch[] {
  return stretches.map((stretch, index) => {
    const portId = portIds[index] ?? portIds[0]
    return { ...stretch, tone: portId === undefined ? 'clear' : studioFlywheelBacklogTone(backlogInto(backlogs, portId)) }
  })
}

function voyageQueues(portIds: readonly StudioVoyagePortId[], backlogs: readonly StudioFlywheelBacklog[], river: StudioVoyageRiver, width: number): VoyageQueue[] {
  return portIds.flatMap((portId): VoyageQueue[] => {
    const backlog = backlogInto(backlogs, portId)
    const place = QUEUE_PLACES[portId]
    const tone = studioFlywheelBacklogTone(backlog)
    if (backlog === undefined || place === undefined || tone === 'clear') return []
    const share = studioVoyageShare(river, place.share)
    const start = studioVoyagePoint(river, share)
    const count = tone === 'stuck' ? Math.min(backlog.waiting, MAX_QUEUE_DOTS) : 0
    return [{
      portId,
      tone,
      text: place.textEnd === undefined
        ? null
        : { value: backlog.waitingText, to: backlog.waitingTo, x: studioVoyageX(place.textEnd.x, width), y: start.y + place.textEnd.dy },
      dots: Array.from({ length: count }, (_, index) => studioVoyagePoint(river, share + (index * QUEUE_GAP_PX) / river.length)),
    }]
  })
}

function portAriaLabel({ label, figures }: StudioOverviewPort): string {
  return [label, figures.map(({ value, text }) => `${value ?? ''} ${text}`.trim()).join('，')].filter(part => part !== '').join('：')
}

function VoyagePort({ port, x, y, tone }: { port: StudioOverviewPort; x: number; y: number; tone: StudioFlywheelBacklogTone }) {
  const { label, to, figures } = port
  return (
    <Link aria-label={portAriaLabel(port)} className={`overview-link overview-port overview-tone-${tone}`} to={to}>
      <circle className="overview-port-halo" cx={x} cy={y} r="17" />
      <circle className="overview-port-ring" cx={x} cy={y} r="12" />
      <circle className="overview-port-dot" cx={x} cy={y} r={tone === 'clear' ? 5 : 6} />
      <text className="overview-name" textAnchor="middle" x={x} y={y + 24}>{label}</text>
      <text className="overview-port-chevron" x={x + studioDrawingTextWidth(label, 14) / 2 + 6} y={y + 24}>›</text>
      <text textAnchor="middle" x={x} y={y + 45}>
        {figures.map(({ value, text }, index) => {
          const gap = index > 0 ? 14 : 0
          return (
            <tspan key={text}>
              {value !== null && <tspan className="overview-value" dx={gap}>{value}</tspan>}
              <tspan className="overview-unit" dx={value === null ? gap : 6}>{text}</tspan>
            </tspan>
          )
        })}
      </text>
      <rect className="overview-hit" height="70" width="180" x={x - 90} y={y - 14} />
    </Link>
  )
}

function VoyageQueueText({ queue: { text, tone } }: { queue: VoyageQueue }) {
  if (text === null) return null
  const width = studioDrawingTextWidth(text.value, 13)
  return (
    <Link className="overview-link" to={text.to}>
      <text className={`overview-queue-text overview-tone-${tone}`} textAnchor="end" x={text.x} y={text.y}>{text.value}</text>
      <rect className="overview-hit" height={QUEUE_HIT_HEIGHT} width={width + 16} x={text.x - width - 8} y={text.y - 20} />
    </Link>
  )
}

/** The title written on the painting, top to bottom, with a small seal under it. */
function VoyageTitle({ x }: { x: number }) {
  return (
    <Link aria-label="山海图，在建" className="overview-link overview-title" to="/ontology">
      <rect className="overview-hit" height="104" width="32" x={x - 16} y="20" />
      <path className="overview-title-bar" d={`M${String(x - 18)} 24v94`} />
      {[...'山海图'].map((char, index) => (
        <text className="overview-title-char" key={char} textAnchor="middle" x={x} y={38 + index * 20}>{char}</text>
      ))}
      <rect className="overview-seal" height="30" rx="2" width="16" x={x - 8} y="88" />
      {[...'在建'].map((char, index) => (
        <text className="overview-seal-char" key={char} textAnchor="middle" x={x} y={100 + index * 13}>{char}</text>
      ))}
    </Link>
  )
}

/** The water on a stretch; none where the issues in front of the port stand still. */
function StretchFlow({ river, stretch: { from, to, tone } }: { river: StudioVoyageRiver; stretch: VoyageTonedStretch }) {
  if (tone === 'stuck') return null
  const length = (to - from) * river.length
  const flow = FLOW[tone]
  return (
    <StudioFlowStreaks
      className={`overview-tone-${tone}`}
      count={Math.max(2, Math.round(length / flow.gap))}
      duration={Math.round(length / flow.speed)}
      length={flow.length}
      path={studioVoyagePath(river, from, to)}
    />
  )
}

/** Adds rules to the document while mounted. The page's CSP forbids a `<style>` element; a constructed stylesheet is not one. */
function useStudioAdoptedRules(rules: string): void {
  useLayoutEffect(() => {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(rules)
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    return () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter(adopted => adopted !== sheet) }
  }, [rules])
}

function VoyageBoat({ river }: { river: StudioVoyageRiver }) {
  useStudioAdoptedRules(useMemo(() => studioBoatKeyframes(river), [river]))
  const offsetPath = `path('${studioVoyagePath(river, 0, 1)}')`
  const start = -LAP_S * LAP_START
  const animationDelay = `${start.toFixed(2)}s`
  return (
    <>
      {Array.from({ length: WAKE_DOTS }, (_, index) => {
        const age = WAKE_DOTS - index
        return (
          <g className="overview-travel overview-lap" key={age} style={{ offsetPath, animationDelay: `${(start + age * WAKE_GAP_S - LAP_S).toFixed(2)}s` }}>
            <circle className="overview-wake" fillOpacity={(0.55 - age * 0.08).toFixed(2)} r={(4.2 - age * 0.5).toFixed(1)} />
          </g>
        )
      })}
      <g className="overview-travel overview-lap" style={{ offsetPath, animationDelay }}>
        <g className="overview-boat-size" style={{ animationDelay }}>
          <g className="overview-boat-heading" style={{ animationDelay }}>
            <g className="overview-boat-bob">
              {/* The hull line of the mark sits at (16, 25) in its 32-unit box. */}
              <LyteboatMarkIcon height={BOAT_SIZE} width={BOAT_SIZE} x={-BOAT_SIZE / 2} y={(-BOAT_SIZE * 25) / 32} />
            </g>
          </g>
        </g>
      </g>
    </>
  )
}

/**
 * The scene at `width`.
 * @param ports - in the river's order.
 * @param flowing - false without a conversation: the water stands still, only the boat sails.
 * @param backlogs - the issues waiting on the way into a port; none colors nothing.
 */
export function StudioOverviewVoyage({ width, ports, flowing, backlogs }: {
  width: number
  ports: readonly StudioOverviewPort[]
  flowing: boolean
  backlogs: readonly StudioFlywheelBacklog[]
}) {
  const id = useId()
  const river = useMemo(() => studioVoyageRiver(width), [width])
  const portIds = ports.map(port => port.id)
  // The issues in front of 飞轮 are the very figure at its port, so only that port takes their color.
  const placed = ports.map(port => ({
    port,
    tone: port.id === 'flywheel' ? studioFlywheelBacklogTone(backlogInto(backlogs, 'flywheel')) : 'clear' as const,
    ...studioVoyagePortPlace(river, port.id),
  }))
  const stretches = tonedStretches(studioVoyageStretches(placed.map(({ share }) => share)), portIds, backlogs)
  const queues = voyageQueues(portIds, backlogs, river, width)
  const drawing = { height: STUDIO_VOYAGE_HEIGHT, width }

  return (
    <div className="overview-layers" style={{ height: STUDIO_VOYAGE_HEIGHT }}>
      <svg className="overview-drawing" {...drawing}>
        <StudioHillGradients id={id} />
        <StudioHills hills={studioVoyageHills('far', width)} id={id} layer="far" />
        <StudioHills hills={studioVoyageHills('main', width)} id={id} layer="main" />
        <StudioHills hills={studioVoyageHills('mid', width)} id={id} layer="mid" />
        <VoyageTitle x={TITLE_X} />
        {stretches.map(({ from, to, tone }) => <path className={`overview-track overview-tone-${tone}`} d={studioVoyagePath(river, from, to)} key={from} />)}
        <text className="overview-unit" x={studioVoyageX(236, width)} y="184">改技能，先评测再上线</text>
        {placed.map(({ port, x, y, tone }) => <VoyagePort key={port.id} port={port} tone={tone} x={x} y={y} />)}
        {/* Over the ports: in a narrow window the click area of 业务洞察 reaches this text. */}
        {queues.map(queue => <VoyageQueueText key={queue.portId} queue={queue} />)}
      </svg>
      <svg aria-hidden="true" className="overview-drawing overview-drawing-moving" style={SCENE_STYLE} {...drawing}>
        {flowing && stretches.map(stretch => <StretchFlow key={stretch.from} river={river} stretch={stretch} />)}
        {queues.map(({ portId, dots }) => (
          <g className="overview-queue" key={portId}>
            {dots.map(({ x, y }) => <circle cx={x} cy={y} key={x} r="4" />)}
          </g>
        ))}
        {placed.map(({ port, x, y, share, tone }) => (
          tone === 'clear'
            ? <circle className="overview-flash" cx={x} cy={y} key={port.id} r="5" style={{ animationDelay: `${((share - FLASH_LEAD - LAP_START) * LAP_S - LAP_S).toFixed(2)}s` }} />
            : <circle className={`overview-beacon overview-tone-${tone}`} cx={x} cy={y} key={port.id} r="6" />
        ))}
        <VoyageBoat river={river} />
      </svg>
      <svg aria-hidden="true" className="overview-drawing overview-drawing-front" {...drawing}>
        <StudioHills hills={studioVoyageHills('near', width)} id={id} layer="near" />
      </svg>
    </div>
  )
}
