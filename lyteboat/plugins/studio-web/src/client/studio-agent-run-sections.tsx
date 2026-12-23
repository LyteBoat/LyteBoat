/**
 * The lower drawing of an agent's overview: how its turns ran, then its
 * skills, its tools, and its sessions. Down a column is the day the river
 * shows above it; along a row is one skill or tool.
 * @module @lyteboat/studio-web/client/studio-agent-run-sections
 */

import { Link } from 'react-router-dom'
import type { StudioAgentRunBucket, StudioAgentRunOverview } from '@lyteboat/contracts/studio'
import { studioRunBarCells, studioRunCountCells, studioRunLineCells, studioRunSecondsCells, type StudioRunCells } from './studio-agent-run-cells.tsx'
import { placeStudioRunSections, studioRunSeconds, type StudioRunColumns } from './studio-agent-run-layout.ts'
import { studioDrawingCount, studioDrawingFitText, studioDrawingTextWidth } from './studio-drawing-text.ts'

const ROW_HEIGHT = 32
const MARGIN = 24

/** A figure at a row's right end. */
interface StudioRunRowTotal {
  text: string
  className: string
}

interface StudioRunRow {
  key: string
  name: string
  mono?: boolean
  /** Null for a row with nowhere to go; it is no link. */
  to: string | null
  height: number
  cells: StudioRunCells
  totals: StudioRunRowTotal[]
}

interface StudioRunSection {
  title: string
  link: { text: string; to: string } | null
  captions: string[]
  rows: StudioRunRow[]
}

/** Where the sections link to. */
export interface StudioAgentRunLinks {
  sessions: string
  erroredSessions: string
  interceptedSessions: string
  skills: string
  skill(name: string): string
  tools: string
  tool(name: string): string
}

function countTotal(count: number): StudioRunRowTotal {
  return { text: studioDrawingCount(count), className: 'overview-skill' }
}

function erroredTotal(count: number): StudioRunRowTotal {
  return { text: studioDrawingCount(count), className: count > 0 ? 'overview-skill run-errored' : 'overview-unit' }
}

function secondsTotal(ms: number | null, className = 'overview-unit'): StudioRunRowTotal {
  return { text: studioRunSeconds(ms), className }
}

const sum = (counts: readonly number[]): number => counts.reduce((total, count) => total + count, 0)

function studioRunTurnsSection({ buckets, totals }: StudioAgentRunOverview, layout: StudioRunColumns, links: StudioAgentRunLinks): StudioRunSection {
  const perBucket = <T,>(figure: (bucket: StudioAgentRunBucket) => T): T[] => buckets.map(figure)
  const firstContents = perBucket(bucket => bucket.firstContentP95Ms)
  return {
    title: '运行',
    link: null,
    captions: ['整段'],
    rows: [
      {
        key: 'unfinished',
        name: '没跑完',
        to: links.erroredSessions,
        height: ROW_HEIGHT,
        cells: studioRunCountCells(layout, perBucket(bucket => bucket.unfinishedCount), true),
        totals: [erroredTotal(totals.unfinishedCount)],
      },
      {
        key: 'intercepted',
        name: '被拦截',
        to: links.interceptedSessions,
        height: ROW_HEIGHT,
        cells: studioRunCountCells(layout, perBucket(bucket => bucket.interceptedCount), false),
        totals: [countTotal(totals.interceptedCount)],
      },
      {
        key: 'duration',
        name: '总耗时 P95',
        to: null,
        height: 56,
        cells: studioRunLineCells(layout, perBucket(bucket => bucket.durationP95Ms)),
        totals: [secondsTotal(totals.durationP95Ms, 'overview-skill')],
      },
      {
        key: 'first-content',
        name: '首内容 P95',
        to: null,
        height: layout.numbered ? ROW_HEIGHT : 44,
        cells: layout.numbered ? studioRunSecondsCells(layout, firstContents) : studioRunLineCells(layout, firstContents),
        totals: [secondsTotal(totals.firstContentP95Ms, 'overview-skill')],
      },
    ],
  }
}

function studioRunSkillsSection({ skills }: StudioAgentRunOverview, layout: StudioRunColumns, links: StudioAgentRunLinks): StudioRunSection {
  const most = Math.max(...skills.flatMap(skill => skill.turnCounts), 1)
  return {
    title: '技能',
    link: { text: `${String(skills.filter(skill => skill.skillId !== null).length)} 个`, to: links.skills },
    captions: ['耗时 P95', '轮数', '出错'],
    rows: skills.map(skill => ({
      key: skill.skillId ?? '',
      name: skill.skillId ?? '没用到技能',
      to: skill.skillId !== null && skill.exists ? links.skill(skill.skillId) : null,
      height: ROW_HEIGHT,
      cells: studioRunBarCells(layout, skill.turnCounts, skill.erroredCounts, most, (count, errored) => `${String(count)} 轮，${String(errored)} 轮出错`),
      totals: [secondsTotal(skill.durationP95Ms), countTotal(sum(skill.turnCounts)), erroredTotal(sum(skill.erroredCounts))],
    })),
  }
}

function studioRunToolsSection({ tools }: StudioAgentRunOverview, layout: StudioRunColumns, links: StudioAgentRunLinks): StudioRunSection {
  const most = Math.max(...tools.flatMap(tool => tool.callCounts), 1)
  return {
    title: '工具',
    link: { text: `${String(tools.length)} 个`, to: links.tools },
    captions: ['平均耗时', '调用', '出错'],
    rows: tools.map(tool => ({
      key: tool.name,
      name: tool.name,
      mono: true,
      to: tool.exists ? links.tool(tool.name) : null,
      height: ROW_HEIGHT,
      cells: studioRunBarCells(layout, tool.callCounts, tool.errorCounts, most, (count, errored) => `调用 ${String(count)} 次，${String(errored)} 次出错`),
      totals: [secondsTotal(tool.averageDurationMs), countTotal(sum(tool.callCounts)), erroredTotal(sum(tool.errorCounts))],
    })),
  }
}

function studioRunSessionsSection({ bucketUnit, buckets, totals }: StudioAgentRunOverview, layout: StudioRunColumns, links: StudioAgentRunLinks): StudioRunSection {
  const counts = buckets.map(bucket => bucket.sessionCount)
  return {
    title: '会话',
    link: { text: `${studioDrawingCount(totals.sessionCount)} 个`, to: links.sessions },
    captions: ['会话', '出错'],
    rows: [{
      key: 'sessions',
      name: bucketUnit === 'hour' ? '每小时的会话' : '每天的会话',
      to: links.sessions,
      height: ROW_HEIGHT,
      cells: studioRunBarCells(layout, counts, buckets.map(bucket => bucket.erroredSessionCount), Math.max(...counts, 1), (count, errored) => `${String(count)} 个会话，${String(errored)} 个出错`),
      totals: [countTotal(totals.sessionCount), erroredTotal(totals.erroredSessionCount)],
    }],
  }
}

function StudioRunSectionHead({ section, layout, y }: { section: StudioRunSection; layout: StudioRunColumns; y: number }) {
  const { title, link, captions } = section
  const captionXs = layout.totalXs.slice(-captions.length)
  const heading = <text className="run-heading" x={MARGIN} y={y + 28}>{title}</text>
  return (
    <>
      {link === null ? heading : (
        <Link aria-label={`${title}，${link.text}`} className="overview-link" to={link.to}>
          <rect className="overview-hit" height="24" width={layout.left - MARGIN} x="16" y={y + 12} />
          {heading}
          <text className="run-heading-link" x={MARGIN + studioDrawingTextWidth(title, 13) + 8} y={y + 28}>{link.text} ›</text>
        </Link>
      )}
      {captions.map((caption, index) => (
        <text className="overview-caption" key={caption} textAnchor="end" x={captionXs[index]} y={y + 28}>{caption}</text>
      ))}
      <line className="overview-rule" x1={MARGIN} x2={layout.width - MARGIN} y1={y + 38.5} y2={y + 38.5} />
    </>
  )
}

function StudioRunSectionRow({ row, captions, layout, y }: { row: StudioRunRow; captions: string[]; layout: StudioRunColumns; y: number }) {
  const { height, mono = false } = row
  const baseline = y + height / 2 + 5
  const totalXs = layout.totalXs.slice(-row.totals.length)
  const name = studioDrawingFitText(row.name, mono ? 12 : 13, layout.left - MARGIN - 12)
  const body = (
    <>
      <rect className="run-row" height={height} width={layout.width} x="0" y={y} />
      <text className={mono ? 'run-tool' : 'overview-skill'} x={MARGIN} y={baseline}>
        {name}
        {name !== row.name && <title>{row.name}</title>}
      </text>
      {row.cells(y, height)}
      {row.totals.map((total, index) => (
        <text className={total.className} key={captions[index]} textAnchor="end" x={totalXs[index]} y={baseline}>{total.text}</text>
      ))}
      <line className="run-row-line" x1={MARGIN} x2={layout.width - MARGIN} y1={y + height - 0.5} y2={y + height - 0.5} />
    </>
  )
  if (row.to === null) return body
  const label = [row.name, ...row.totals.map((total, index) => `${captions[index] ?? ''} ${total.text}`)].join('，')
  return <Link aria-label={label} className="overview-link" to={row.to}>{body}</Link>
}

/** The sections over the river's columns; an agent without skills or tools has no such section. */
export function StudioAgentRunSections({ overview, layout, links }: { overview: StudioAgentRunOverview; layout: StudioRunColumns; links: StudioAgentRunLinks }) {
  const { placed, height } = placeStudioRunSections<StudioRunRow, StudioRunSection>([
    studioRunTurnsSection(overview, layout, links),
    ...overview.skills.length > 0 ? [studioRunSkillsSection(overview, layout, links)] : [],
    ...overview.tools.length > 0 ? [studioRunToolsSection(overview, layout, links)] : [],
    studioRunSessionsSection(overview, layout, links),
  ])
  return (
    <svg className="overview-drawing run-sections" height={height} width={layout.width}>
      <rect className="run-latest" height={height} width={layout.columnWidth} x={layout.latest.x} y="0" />
      {placed.map(({ section, y, rows }) => (
        <g key={section.title}>
          <StudioRunSectionHead layout={layout} section={section} y={y} />
          {rows.map(({ row, y: rowY }) => (
            <StudioRunSectionRow captions={section.captions} key={row.key} layout={layout} row={row} y={rowY} />
          ))}
        </g>
      ))}
    </svg>
  )
}
