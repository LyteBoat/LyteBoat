/**
 * A session as stored, read-only: the whole log as JSONL in a panel over the
 * timeline, and one row's own events as JSON in a drawer. Either reads the log
 * when it opens, and offers what it shows as a download. Sessions are end
 * users' records, so nothing here writes them.
 * @module @lyteboat/studio-web/client/studio-session-raw
 */

import { useCallback, useMemo } from 'react'
import type { StudioSessionRaw } from '@lyteboat/contracts/studio'
import { studioApi } from './studio-api-client.ts'
import { useStudioCall } from './studio-call-state.ts'
import { StudioCopyButton, downloadStudioFile } from './studio-code-body.tsx'
import { DownloadIcon } from './studio-icons.tsx'
import { studioSessionRowNumber, studioSessionRowRecord, studioSessionTimestampText, type StudioSessionRow } from './studio-session-rows.ts'
import { studioSessionRoleLabel } from './studio-session-timeline.tsx'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

/** A stored session as JSONL: the header, then one event per line. */
export function studioSessionJsonl({ header, events }: StudioSessionRaw): string {
  return [header, ...events].map(line => JSON.stringify(line)).join('\n')
}

/** The whole log over the timeline; `text` is empty while it is on its way. */
export function StudioSessionRawPanel({ sessionId, text }: { sessionId: string; text: string }) {
  return (
    <div className="session-raw-drawer">
      <div className="session-raw-drawer-head">
        <span className="kv-label">原始记录（JSONL）</span>
        <div className="button-row">
          <button className="action-button" disabled={text === ''} onClick={() => downloadStudioFile(`${sessionId}.jsonl`, text, 'application/jsonl')} type="button">下载</button>
        </div>
      </div>
      <textarea aria-label="原始记录" className="code-textarea" readOnly rows={14} spellCheck={false} value={text} />
    </div>
  )
}

/** The drawer with the stored events behind one row. */
export function StudioSessionRecordDrawer({ agentId, sessionId, row, index, onClose }: { agentId: string; sessionId: string; row: StudioSessionRow; index: number; onClose(): void }) {
  const raw = useStudioCall(useCallback(() => studioApi.sessionRaw(agentId, sessionId), [agentId, sessionId]))
  const text = useMemo(() => raw.answer === null ? null : JSON.stringify(studioSessionRowRecord(row.item, raw.answer.events), null, 2), [raw.answer, row])
  const number = studioSessionRowNumber(index)
  return (
    <StudioSideDrawer
      headerActions={(
        <>
          <span className="sdt-drawer-caption">{`${studioSessionRoleLabel(row)} #${number} · ${studioSessionTimestampText(row.item.time)}`}</span>
          {text !== null && (
            <>
              <StudioCopyButton title="原始记录" value={text} />
              <button aria-label="下载原始记录" className="icon-action-button" onClick={() => downloadStudioFile(`${sessionId}-${number}.json`, text, 'application/json')} title="下载原始记录" type="button">
                <DownloadIcon />
              </button>
            </>
          )}
        </>
      )}
      onClose={onClose}
      title="原始记录"
      width={880}
    >
      {text === null
        ? <div className="empty-surface">{raw.error ?? '载入中…'}</div>
        : <pre className="sdt-json">{text}</pre>}
    </StudioSideDrawer>
  )
}
