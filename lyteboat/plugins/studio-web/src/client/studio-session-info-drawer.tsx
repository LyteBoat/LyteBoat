/**
 * The drawer with everything about a session as a whole: its summary, and the
 * state its tools have accumulated. The detail's head keeps only who, how big,
 * and whether anything failed.
 * @module @lyteboat/studio-web/client/studio-session-info-drawer
 */

import type { ReactNode } from 'react'
import type { JsonValue } from '@lyteboat/contracts'
import type { StudioSessionDetail } from '@lyteboat/contracts/studio'
import { StudioCopyButton } from './studio-code-body.tsx'
import { formatStudioSessionSeconds } from './studio-session-format.ts'
import { StudioSessionOwnerBadge } from './studio-session-owner.tsx'
import { studioSessionTimestampText, type StudioSessionFigures } from './studio-session-rows.ts'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

function StudioSessionInfoRow({ label, mono = false, keyMono = false, children }: { label: string; mono?: boolean; keyMono?: boolean; children: ReactNode }) {
  return (
    <div className="si-row">
      <span className={`si-k${keyMono ? ' mono' : ''}`} title={label}>{label}</span>
      <span className={`si-v${mono ? ' mono' : ''}`}>{children}</span>
    </div>
  )
}

function studioSessionStateText(value: JsonValue): string {
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/** The drawer of a loaded session. */
export function StudioSessionInfoDrawer({ detail: { summary, state }, figures, onClose }: { detail: StudioSessionDetail; figures: StudioSessionFigures; onClose(): void }) {
  const stateEntries: [string, JsonValue][] = [...Object.entries(state), ['tools_used', figures.toolCalls]]
  return (
    <StudioSideDrawer onClose={onClose} title="会话信息" width={640}>
      <section className="si-sec">
        <h3>概要</h3>
        <StudioSessionInfoRow label="会话 ID" mono>
          {summary.sessionId}
          <StudioCopyButton title="会话 ID" value={summary.sessionId} />
        </StudioSessionInfoRow>
        {summary.owner !== undefined && <StudioSessionInfoRow label="用户">{summary.owner.id}<StudioSessionOwnerBadge owner={summary.owner} /></StudioSessionInfoRow>}
        <StudioSessionInfoRow label="开始" mono>{studioSessionTimestampText(summary.createdAt)}</StudioSessionInfoRow>
        <StudioSessionInfoRow label="最后更新" mono>{studioSessionTimestampText(summary.updatedAt)}</StudioSessionInfoRow>
        <StudioSessionInfoRow label="规模">{summary.turnCount} 轮，{summary.messageCount} 条消息</StudioSessionInfoRow>
        {figures.toolCalls > 0 && (
          <StudioSessionInfoRow label="工具">
            <span>
              {figures.toolCalls} 次
              {figures.toolErrors > 0 && <>，<span className="sd-err">{figures.toolErrors} 次出错</span></>}
              {figures.toolSlow > 0 && <>，{figures.toolSlow} 次偏慢</>}
            </span>
          </StudioSessionInfoRow>
        )}
        {figures.totalMs !== null && <StudioSessionInfoRow label="用时合计" mono>{formatStudioSessionSeconds(figures.totalMs)}</StudioSessionInfoRow>}
      </section>

      <section className="si-sec">
        <h3>会话状态 <small>{stateEntries.length} 项</small></h3>
        {stateEntries.map(([key, value]) => (
          <StudioSessionInfoRow key={key} keyMono label={key} mono>
            <span className="si-wrap">{studioSessionStateText(value)}</span>
            <StudioCopyButton title={`${key} 的值`} value={studioSessionStateText(value)} />
          </StudioSessionInfoRow>
        ))}
      </section>
    </StudioSideDrawer>
  )
}
