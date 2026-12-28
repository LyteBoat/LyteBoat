/**
 * The overview at `/`, also behind the system drawer at `/users` and
 * `/system`: the river from port to port through 山海图, and where the
 * conversations of the chosen days went. The days are in the URL. While the
 * Studio shows the flywheel, 飞轮 and 业务洞察 are ports too, the river goes
 * on to how the turns scored, and the issues waiting to be confirmed or to
 * become eval cases color the stretch in front of the port they wait for.
 * @module @lyteboat/studio-web/client/studio-overview-page
 */

import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { StudioDateRange } from './studio-date-range.tsx'
import { studioDayRangeText, studioToday, studioWithDayRange } from './studio-days.ts'
import { studioDrawingCount } from './studio-drawing-text.ts'
import { useStudioElementWidth } from './studio-element-width.ts'
import {
  studioFlywheelBacklogs,
  studioFlywheelInsightStop,
  studioFlywheelIssuesStop,
  type StudioFlywheelBacklog,
  type StudioFlywheelInsightStop,
  type StudioFlywheelIssuesStop,
} from './studio-flywheel-score-overview.ts'
import { STUDIO_FLYWHEEL_PATH } from './studio-flywheel-workspace.ts'
import { STUDIO_INSIGHT_PATH } from './studio-insight-workspace.ts'
import { studioOverviewDaysIn } from './studio-overview-days.ts'
import type { StudioOverviewFigure } from './studio-overview-evals-summary.ts'
import { studioRiverModel, type StudioRiverModel } from './studio-overview-river-model.ts'
import { StudioOverviewRiver } from './studio-overview-river.tsx'
import { isStudioOverviewComplete, studioAgentNamesOf, useStudioOverviewSummary, type StudioOverviewSummary } from './studio-overview-summary.ts'
import { StudioOverviewVoyage, type StudioOverviewPort } from './studio-overview-voyage.tsx'
import { useStudioShell } from './studio-shell.tsx'
import { useStudioTimeZone } from './studio-time-zone-gate.tsx'

/** Below this the skill names and tool errors no longer fit between the columns; the page scrolls sideways instead. */
const DRAWING_MIN_WIDTH = 1080

function evalsPort(evals: StudioOverviewSummary['evals']): StudioOverviewPort {
  const port = { id: 'evals', label: '评测', to: '/evals' } as const
  switch (evals.state) {
    case 'loading': return { ...port, figures: [] }
    case 'failed': return { ...port, figures: [{ value: null, text: '载入失败' }] }
    case 'ready': return { ...port, to: evals.data.port.to, figures: [evals.data.port] }
  }
}

/**
 * A port whose figure comes from the flywheel's scores.
 * @param port - the port with the page's root, where it leads until the scores are read.
 * @param stop - what the port says once the scores are read; null before, and when they could not be.
 */
function scoredPort(port: Omit<StudioOverviewPort, 'figures'>, scores: StudioOverviewSummary['scores'], stop: StudioFlywheelInsightStop | StudioFlywheelIssuesStop | null): StudioOverviewPort {
  if (stop !== null) return { ...port, to: stop.port.to, figures: [stop.port] }
  return { ...port, figures: scores?.state === 'failed' ? [{ value: null, text: '载入失败' }] : [] }
}

/** The lower half until there is something to draw. */
function StudioOverviewNotice({ fleet }: { fleet: StudioOverviewSummary['fleet'] }) {
  if (fleet.state === 'failed') return <div className="overview-empty">载入失败</div>
  if (fleet.state === 'loading') return <div className="overview-empty">载入中…</div>
  return (
    <div className="overview-empty">
      {fleet.data.everTalked ? '这段时间没有对话' : (
        <>
          还没有对话
          <Link className="btn btn-accent" to="/agents">和它对话</Link>
        </>
      )}
    </div>
  )
}

function StudioOverviewLower({ summary, model, insight, flywheel, backlogs, width }: {
  summary: StudioOverviewSummary
  model: StudioRiverModel | null
  insight: StudioFlywheelInsightStop | null
  flywheel: StudioFlywheelIssuesStop | null
  backlogs: readonly StudioFlywheelBacklog[]
  width: number
}) {
  if (!isStudioOverviewComplete(summary)) return <div className="overview-empty">载入中…</div>
  if (model === null || model.turnCount === 0) return <StudioOverviewNotice fleet={summary.fleet} />
  return <StudioOverviewRiver backlogs={backlogs} evals={summary.evals} flywheel={flywheel} insight={insight} model={model} width={width} />
}

/** The page at `/`. */
export function StudioOverviewPage() {
  const shell = useStudioShell()
  const { agents, agentsError, agentsLoading } = shell
  const flywheelShown = shell.flywheelShown === true
  const timeZone = useStudioTimeZone()
  const [searchParams, setSearchParams] = useSearchParams()
  const [today] = useState(() => studioToday(new Date(), timeZone))
  const range = studioOverviewDaysIn(searchParams, today)
  const daySearch = `?${studioWithDayRange(new URLSearchParams(), range).toString()}`
  // The first reading waits for the gate too: one that started without it would be made again, with the scores, once it opens.
  const summary = useStudioOverviewSummary({ agents, ready: !agentsLoading && shell.flywheelShown !== null, scored: flywheelShown, range, today })
  const [pageRef, pageWidth] = useStudioElementWidth<HTMLDivElement>()
  const { fleet, evals } = summary
  // Scores that are on their way or could not be read leave the river as it is without them.
  const scores = flywheelShown && summary.scores?.state === 'ready' ? summary.scores.data : null
  const model = useMemo(
    () => fleet.state === 'ready' ? studioRiverModel(fleet.data.agents, studioAgentNamesOf(agents), daySearch, scores) : null,
    [agents, daySearch, fleet, scores],
  )
  const insight = useMemo(() => scores === null ? null : studioFlywheelInsightStop(scores, daySearch), [daySearch, scores])
  const flywheel = useMemo(() => scores === null ? null : studioFlywheelIssuesStop(scores, daySearch), [daySearch, scores])
  const { recentScores } = summary
  // Whether issues are stuck is read from the last days; without that reading, from the days shown.
  const backlogs = useMemo(() => scores === null ? [] : studioFlywheelBacklogs(scores, daySearch, recentScores ?? scores), [daySearch, recentScores, scores])

  const agentFigures: StudioOverviewFigure[] = []
  if (agentsError !== null) agentFigures.push({ value: null, text: '智能体载入失败' })
  else if (!agentsLoading) agentFigures.push({ value: studioDrawingCount(agents.length), text: '个智能体' })
  if (fleet.state === 'failed') agentFigures.push({ value: null, text: '对话载入失败' })
  else if (model !== null) agentFigures.push({ value: studioDrawingCount(model.turnCount), text: '轮对话' })
  const ports: StudioOverviewPort[] = [
    evalsPort(evals),
    { id: 'agents', label: '轻舟', to: `/agents${daySearch}`, figures: agentFigures },
    ...flywheelShown
      ? [
          scoredPort({ id: 'flywheel', label: '飞轮', to: STUDIO_FLYWHEEL_PATH }, summary.scores, flywheel),
          scoredPort({ id: 'insight', label: '业务洞察', to: STUDIO_INSIGHT_PATH }, summary.scores, insight),
        ]
      : [],
  ]
  const width = pageWidth === null || pageWidth === 0 ? null : Math.max(pageWidth, DRAWING_MIN_WIDTH)

  return (
    <div className="overview-page" ref={pageRef}>
      {width !== null && (
        <>
          <div className="overview-upper" style={{ width }}>
            <section className="overview-voyage theme-rail">
              <h1 className="sr-only">概览</h1>
              <StudioOverviewVoyage backlogs={backlogs} flowing={model !== null && model.turnCount > 0} ports={ports} width={width} />
            </section>
            <div className="overview-date">
              <StudioDateRange
                barClassName="theme-rail"
                onSelect={next => setSearchParams(previous => studioWithDayRange(previous, next), { replace: true })}
                range={range}
                today={today}
              />
            </div>
          </div>
          <section aria-label={`${studioDayRangeText(range)} 的对话`} style={{ width }}>
            <StudioOverviewLower backlogs={backlogs} flywheel={flywheel} insight={insight} model={model} summary={summary} width={width} />
          </section>
        </>
      )}
    </div>
  )
}
