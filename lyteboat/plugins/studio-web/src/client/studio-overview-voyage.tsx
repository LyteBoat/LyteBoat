/**
 * The upper half of the overview. The hills together are 山海图 and only
 * carry its title; the pages are ports on the river that winds between them.
 * Three drawings on top of each other: far hills, river and ports; everything
 * that moves; the near hills the boat disappears behind.
 * @module @lyteboat/studio-web/client/studio-overview-voyage
 */

import { useId, useLayoutEffect, useMemo, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { StudioFlowStreaks } from './studio-drawing-flow-streaks.tsx'
import { StudioHillGradients, StudioHills } from './studio-drawing-hills.tsx'
import { studioDrawingTextWidth } from './studio-drawing-text.ts'
import { LyteboatMarkIcon } from './studio-icons.tsx'
import type { StudioOverviewFigure } from './studio-overview-evals-summary.ts'
import {
  STUDIO_VOYAGE_HEIGHT,
  studioBoatKeyframes,
  studioVoyagePath,
  studioVoyagePoint,
  studioVoyageRiver,
  studioVoyageShare,
  studioVoyageX,
  type StudioVoyageRiver,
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
const FLOW = { gap: 130, speed: 70, length: 14 }

/** The title's seal lines up with the page margin, whatever the width. */
const TITLE_X = 32

type StudioPortId = 'evals' | 'agents'

/** Places on the river, as shares of its length in the 1440 drawing: evaluated before release, then on to the agents. */
const PORT_SHARES: Readonly<Record<StudioPortId, number>> = { evals: 0.116, agents: 0.536 }

type StudioVoyageStyle = CSSProperties & { '--overview-lap': string }
const SCENE_STYLE: StudioVoyageStyle = { '--overview-lap': `${String(LAP_S)}s` }

/** A port as the page describes it. */
export interface StudioOverviewPort {
  id: StudioPortId
  label: string
  to: string
  /** Empty while loading. */
  figures: readonly StudioOverviewFigure[]
}

function portAriaLabel({ label, figures }: StudioOverviewPort): string {
  return [label, figures.map(({ value, text }) => `${value ?? ''} ${text}`.trim()).join('，')].filter(part => part !== '').join('：')
}

function VoyagePort({ port, x, y }: { port: StudioOverviewPort; x: number; y: number }) {
  const { label, to, figures } = port
  return (
    <Link aria-label={portAriaLabel(port)} className="overview-link overview-port overview-tone-clear" to={to}>
      <circle className="overview-port-halo" cx={x} cy={y} r="17" />
      <circle className="overview-port-ring" cx={x} cy={y} r="12" />
      <circle className="overview-port-dot" cx={x} cy={y} r={5} />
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

/** A stretch of the river between two places, as shares of its length. */
interface VoyageStretch {
  from: number
  to: number
}

function StretchFlow({ river, stretch: { from, to } }: { river: StudioVoyageRiver; stretch: VoyageStretch }) {
  const length = (to - from) * river.length
  return (
    <StudioFlowStreaks
      className="overview-tone-clear"
      count={Math.max(2, Math.round(length / FLOW.gap))}
      duration={Math.round(length / FLOW.speed)}
      length={FLOW.length}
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
 */
export function StudioOverviewVoyage({ width, ports, flowing }: { width: number; ports: readonly StudioOverviewPort[]; flowing: boolean }) {
  const id = useId()
  const river = useMemo(() => studioVoyageRiver(width), [width])
  const placed = ports.map((port) => {
    const share = studioVoyageShare(river, PORT_SHARES[port.id])
    return { port, share, ...studioVoyagePoint(river, share) }
  })
  const shares = placed.map(({ share }) => share)
  const stretches = [...shares, 1].map((to, index): VoyageStretch => ({ from: shares[index - 1] ?? 0, to }))
  const drawing = { height: STUDIO_VOYAGE_HEIGHT, width }

  return (
    <div className="overview-layers" style={{ height: STUDIO_VOYAGE_HEIGHT }}>
      <svg className="overview-drawing" {...drawing}>
        <StudioHillGradients id={id} />
        <StudioHills hills={studioVoyageHills('far', width)} id={id} layer="far" />
        <StudioHills hills={studioVoyageHills('main', width)} id={id} layer="main" />
        <StudioHills hills={studioVoyageHills('mid', width)} id={id} layer="mid" />
        <VoyageTitle x={TITLE_X} />
        {stretches.map(({ from, to }) => <path className="overview-track overview-tone-clear" d={studioVoyagePath(river, from, to)} key={from} />)}
        <text className="overview-unit" x={studioVoyageX(236, width)} y="184">改技能，先评测再上线</text>
        {placed.map(({ port, x, y }) => <VoyagePort key={port.id} port={port} x={x} y={y} />)}
      </svg>
      <svg aria-hidden="true" className="overview-drawing overview-drawing-moving" style={SCENE_STYLE} {...drawing}>
        {flowing && stretches.map(stretch => <StretchFlow key={stretch.from} river={river} stretch={stretch} />)}
        {placed.map(({ port, x, y, share }) => (
          <circle className="overview-flash" cx={x} cy={y} key={port.id} r="5" style={{ animationDelay: `${((share - FLASH_LEAD - LAP_START) * LAP_S - LAP_S).toFixed(2)}s` }} />
        ))}
        <VoyageBoat river={river} />
      </svg>
      <svg aria-hidden="true" className="overview-drawing overview-drawing-front" {...drawing}>
        <StudioHills hills={studioVoyageHills('near', width)} id={id} layer="near" />
      </svg>
    </div>
  )
}
