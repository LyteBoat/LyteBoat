/**
 * The sessions of an agent that errored last, one row each, linking to the
 * session.
 * @module @lyteboat/studio-web/client/studio-agent-run-errored-sessions
 */

import { Link } from 'react-router-dom'
import type { StudioErroredSession } from '@lyteboat/contracts/studio'
import type { StudioRunMoment } from './studio-agent-run-layout.ts'

/** `clock` reads the Studio's time zone; `sessionTo` is where a row links to. */
export function StudioAgentRunErroredSessions({ sessions, clock, sessionTo }: {
  sessions: readonly StudioErroredSession[]
  clock(epochMs: number): StudioRunMoment
  sessionTo(session: StudioErroredSession): string
}) {
  return (
    <div className="run-errors">
      <div className="run-errors-row run-errors-head">
        <span>最近出错的会话</span>
        <span>错在哪</span>
        <span>用户</span>
        <span>时间</span>
      </div>
      {sessions.map((session) => {
        const { day, time } = clock(session.erroredAt)
        return (
          <Link className="run-errors-row" key={session.sessionId} to={sessionTo(session)}>
            <span className="run-errors-question">{session.question ?? session.sessionId}</span>
            <span className="run-errors-cause">
              {session.unfinished || session.failedTool === undefined
                ? '没跑完'
                : <><code>{session.failedTool}</code> 出错</>}
            </span>
            <span className="run-errors-user">{session.owner?.id ?? '匿名'}</span>
            <span className="run-errors-time">{`${day} ${time}`}</span>
          </Link>
        )
      })}
    </div>
  )
}
