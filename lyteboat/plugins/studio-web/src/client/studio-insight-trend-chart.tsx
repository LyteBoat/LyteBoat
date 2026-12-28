/**
 * 总览's small chart of the last days: a bar per day for the requests, a line
 * for the mean score, the selected day's bar in the accent color. A bar picks
 * its day.
 * @module @lyteboat/studio-web/client/studio-insight-trend-chart
 */

import type { StudioFlywheelTrends } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_SCORING_MAX_SCORE, studioScoringTotalText } from './studio-flywheel-scoring.ts'
import { studioInsightCountText } from './studio-insight-format.ts'
import { studioInsightTrendSlots } from './studio-insight-trend-slots.ts'

const CHART_WIDTH = 352
const CHART_TOP = 16
const CHART_BASE = 128
const BAR_WIDTH = 16
const BAR_MAX = (CHART_BASE - CHART_TOP) / 2

function studioShortDay(day: string): string {
  return day.slice(5)
}

/**
 * @param points - the trend's days.
 * @param lastDay - the chart's last day.
 * @param selectedDay - the day whose figures the note under the chart reads.
 */
export function StudioInsightTrendChart({ points, lastDay, selectedDay, onSelectDay }: {
  points: StudioFlywheelTrends['points']
  lastDay: string
  selectedDay: string
  onSelectDay(day: string): void
}) {
  const slots = studioInsightTrendSlots(points, lastDay)
  const step = CHART_WIDTH / slots.length
  const maxVolume = Math.max(0, ...slots.map(slot => slot.volume))
  const scoreY = (score: number): number => CHART_BASE - (score / STUDIO_SCORING_MAX_SCORE) * (CHART_BASE - CHART_TOP)
  const centerX = (index: number): number => index * step + step / 2
  const scored = slots.flatMap((slot, index) => (slot.score === null ? [] : [{ day: slot.day, x: centerX(index), y: scoreY(slot.score) }]))
  const selected = slots.find(slot => slot.day === selectedDay)
  const midY = scoreY(STUDIO_SCORING_MAX_SCORE / 2)
  return (
    <>
      <div style={{ paddingTop: 16 }}>
        <svg aria-label="近 14 天请求量和均分" className="flywheel-chart" height={152} role="img" viewBox={`0 0 ${String(CHART_WIDTH)} 152`} width="100%">
          <line className="grid" x1={0} x2={CHART_WIDTH} y1={CHART_TOP} y2={CHART_TOP} />
          <text className="tick" textAnchor="end" x={CHART_WIDTH} y={CHART_TOP - 4}>{STUDIO_SCORING_MAX_SCORE}</text>
          <line className="grid" x1={0} x2={CHART_WIDTH} y1={midY} y2={midY} />
          <text className="tick" textAnchor="end" x={CHART_WIDTH} y={midY - 4}>{STUDIO_SCORING_MAX_SCORE / 2}</text>
          <line className="axis" x1={0} x2={CHART_WIDTH} y1={CHART_BASE} y2={CHART_BASE} />
          {maxVolume > 0 && slots.map((slot, index) => {
            const height = (slot.volume / maxVolume) * BAR_MAX
            return (
              <rect className={`bar ${slot.day === selectedDay ? 'on' : ''}`} height={height} key={slot.day} onClick={() => onSelectDay(slot.day)} rx={2} width={BAR_WIDTH} x={centerX(index) - BAR_WIDTH / 2} y={CHART_BASE - height}>
                <title>{`${slot.day} · 请求 ${studioInsightCountText(slot.requests)}${slot.score === null ? '' : ` · 均分 ${studioScoringTotalText(slot.score)}`}`}</title>
              </rect>
            )
          })}
          {scored.length > 1 && <polyline className="line" points={scored.map(point => `${String(point.x)},${String(point.y)}`).join(' ')} />}
          {scored.map(point => <circle className="dot" cx={point.x} cy={point.y} key={point.day} r={point.day === selectedDay ? 3 : 2} />)}
          <text className="tick" x={0} y={144}>{studioShortDay(slots[0]?.day ?? lastDay)}</text>
          <text className="tick on" textAnchor="end" x={CHART_WIDTH} y={144}>{studioShortDay(lastDay)}</text>
        </svg>
      </div>
      <div className="flywheel-chart-note">
        {maxVolume === 0 && '近 14 天没有请求'}
        {maxVolume > 0 && selected !== undefined && (
          <>
            <span className="flywheel-mono">{studioShortDay(selected.day)}</span>
            <span>请求 <b>{studioInsightCountText(selected.requests)}</b></span>
            <span>均分 <b>{studioScoringTotalText(selected.score)}</b></span>
          </>
        )}
      </div>
    </>
  )
}
