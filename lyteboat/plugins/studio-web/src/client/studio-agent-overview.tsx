/**
 * An agent's overview: how it ran over the days the URL asks for (`?day=`,
 * `?from=`; the last seven without them, thirty at most). It reads the run
 * metrics only and shows no score. The turns and the errored sessions load
 * apart, so one failing leaves the other.
 * @module @lyteboat/studio-web/client/studio-agent-overview
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { STUDIO_AGENT_RUN_MAX_DAYS, StudioAgent, StudioAgentRunBucket, StudioAgentRunOverview, StudioErroredSessionsAnswer, StudioSessionTurnStatus } from '@lyteboat/contracts/studio'
import { StudioAgentRunErroredSessions } from './studio-agent-run-errored-sessions.tsx'
import { STUDIO_RUN_RIVER_HEIGHT, studioRunClock, studioRunColumns } from './studio-agent-run-layout.ts'
import { StudioAgentRunRiver } from './studio-agent-run-river.tsx'
import { StudioAgentRunSections, type StudioAgentRunLinks } from './studio-agent-run-sections.tsx'
import { studioApi } from './studio-api-client.ts'
import { StudioDateRange } from './studio-date-range.tsx'
import { studioDayRangeIn, studioRecentDays, studioSpanDays, studioToday, studioWithDayRange, type StudioDayRange } from './studio-days.ts'
import { useStudioElementWidth } from './studio-element-width.ts'
import { studioLoadOf, type StudioLoad } from './studio-load-state.ts'
import { studioSessionListSearch } from './studio-session-filter-conditions.ts'
import { useStudioShell } from './studio-shell.tsx'
import { useStudioTimeZone } from './studio-time-zone-gate.tsx'

/** Below this width seven days of numbers collide, and the page scrolls sideways instead. */
const DRAWING_MIN_WIDTH = 820
const DEFAULT_DAYS = 7
/** The contract's constant, spelled again: importing it as a value would bundle the contract's schemas. */
const MAX_DAYS: typeof STUDIO_AGENT_RUN_MAX_DAYS = 30

interface StudioAgentRunReading {
  runs: StudioLoad<StudioAgentRunOverview>
  errored: StudioLoad<StudioErroredSessionsAnswer>
  /** When the figures arrived, epoch ms: today's river flows this far. */
  readAt: number
}

/** The figures of a range; while another range loads, the last ones stay, so the page does not flash. */
function useStudioAgentRunReading(agentId: string, { fromDay, toDay }: StudioDayRange): StudioAgentRunReading | null {
  const [reading, setReading] = useState<StudioAgentRunReading | null>(null)

  useEffect(() => {
    let cancelled = false
    const range = { fromDay, toDay }
    const read = async (): Promise<void> => {
      const [runs, errored] = await Promise.all([studioLoadOf(studioApi.agentRuns(agentId, range)), studioLoadOf(studioApi.erroredSessions(agentId, range))])
      if (!cancelled) setReading({ runs, errored, readAt: Date.now() })
    }
    void read()
    return () => { cancelled = true }
  }, [agentId, fromDay, toDay])

  return reading
}

function studioRunSessionsPath(agentPath: string, from: StudioAgentRunBucket | undefined, to: StudioAgentRunBucket | undefined, only?: StudioSessionTurnStatus): string {
  if (from === undefined || to === undefined) return `${agentPath}/sessions`
  return `${agentPath}/sessions?${studioSessionListSearch({ since: from.startedAt, until: to.endedAt - 1 }, only)}`
}

function studioAgentRunLinks(agentPath: string, { buckets }: StudioAgentRunOverview): StudioAgentRunLinks {
  const sessions = (only?: StudioSessionTurnStatus): string => studioRunSessionsPath(agentPath, buckets[0], buckets.at(-1), only)
  return {
    sessions: sessions(),
    erroredSessions: sessions('errored'),
    interceptedSessions: sessions('intercepted'),
    skills: `${agentPath}/skills`,
    skill: name => `${agentPath}/skills?${new URLSearchParams({ skill: name }).toString()}`,
    tools: `${agentPath}/tools`,
    tool: name => `${agentPath}/tools?${new URLSearchParams({ tool: name }).toString()}`,
  }
}

function StudioLoadedOverview({ agentPath, reading, width, dateRange }: { agentPath: string; reading: StudioAgentRunReading; width: number; dateRange: ReactNode }) {
  const { openDock } = useStudioShell()
  const timeZone = useStudioTimeZone()
  const clock = useMemo(() => studioRunClock(timeZone), [timeZone])
  const { runs, errored, readAt } = reading
  const overview = runs.state === 'ready' ? runs.data : null
  const talked = overview === null || overview.totals.turnCount > 0
  const layout = overview === null ? null : studioRunColumns(overview, width, readAt, clock)

  return (
    <>
      <div className="overview-upper" style={{ width }}>
        <section aria-label="对话" className="overview-voyage theme-rail" style={{ height: STUDIO_RUN_RIVER_HEIGHT }}>
          {overview !== null && layout !== null
            ? <StudioAgentRunRiver bucketTo={bucket => studioRunSessionsPath(agentPath, bucket, bucket)} layout={layout} overview={overview} />
            : <div className="run-river-note">载入失败</div>}
        </section>
        {dateRange}
      </div>
      {talked ? (
        <div className="run-body" style={{ width }}>
          {overview !== null && layout !== null && <StudioAgentRunSections layout={layout} links={studioAgentRunLinks(agentPath, overview)} overview={overview} />}
          {errored.state === 'failed' && <div className="run-note">最近出错的会话：载入失败</div>}
          {errored.state === 'ready' && errored.data.sessions.length > 0 && (
            <StudioAgentRunErroredSessions
              clock={clock}
              sessions={errored.data.sessions}
              sessionTo={session => `${agentPath}/sessions?${new URLSearchParams({ session: session.sessionId }).toString()}`}
            />
          )}
        </div>
      ) : (
        <div className="run-empty" style={{ width }}>
          {/* 「用户」 because the figures leave the Studio's own test conversations out. */}
          <p>这段时间没有用户对话</p>
          {openDock !== null && <button className="btn" onClick={openDock} type="button">和它对话</button>}
        </div>
      )}
    </>
  )
}

/** The 概览 section of an agent's workspace; only inside `StudioTimeZoneGate`. */
export function StudioAgentOverview({ agent }: { agent: StudioAgent }) {
  const timeZone = useStudioTimeZone()
  const [searchParams, setSearchParams] = useSearchParams()
  const [today] = useState(() => studioToday(new Date(), timeZone))
  const chosen = studioDayRangeIn(searchParams, today) ?? studioRecentDays(today, DEFAULT_DAYS)
  const range = studioSpanDays(chosen) > MAX_DAYS ? studioRecentDays(chosen.toDay, MAX_DAYS) : chosen
  const reading = useStudioAgentRunReading(agent.id, range)
  const [pageRef, pageWidth] = useStudioElementWidth<HTMLDivElement>()

  const dateRange = (
    <div className="overview-date">
      <StudioDateRange
        barClassName="theme-rail"
        onSelect={next => setSearchParams(current => studioWithDayRange(current, next), { replace: true })}
        range={range}
        today={today}
      />
    </div>
  )

  return (
    <div className="overview-page" ref={pageRef}>
      {pageWidth !== null && pageWidth > 0 && reading !== null && (
        <StudioLoadedOverview agentPath={`/agents/${encodeURIComponent(agent.id)}`} dateRange={dateRange} reading={reading} width={Math.max(pageWidth, DRAWING_MIN_WIDTH)} />
      )}
      {reading === null && <div className="overview-empty">载入中…</div>}
    </div>
  )
}
