/**
 * The 业务洞察 page's 日报: the report of the range's last day, its quotes
 * opening the turns they cite in a drawer over the report, the attempt that
 * is pending or failed, and,
 * for an editor, writing it again. A pending attempt is read again until it
 * ends, as long as a scoring process is there to write it; without one the
 * tab says the attempt waits and stops reading. A failed one is shown with
 * its reason and never waited for.
 * @module @lyteboat/studio-web/client/studio-insight-report-tab
 */

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import type { StudioFlywheelReport } from '@lyteboat/contracts/studio-flywheel'
import { studioApi, studioErrorCode, studioErrorMessage } from './studio-api-client.ts'
import { useStudioPolling } from './studio-call-state.ts'
import { useStudioAlert } from './studio-confirm-dialog.tsx'
import { studioInsightGenerateErrorText } from './studio-insight-error-copy.ts'
import { StudioInsightLoadError, StudioInsightSectionHead } from './studio-insight-primitives.tsx'
import { useStudioInsightReading } from './studio-insight-reading.ts'
import { studioInsightReportCitationOf } from './studio-insight-report-citation.ts'
import { studioInsightReportDocument } from './studio-insight-report-document.ts'
import { STUDIO_INSIGHT_REPORT_WAITING_NOTICE, isStudioInsightReportAwaited, studioInsightReportAttempt, studioInsightReportSubtitle } from './studio-insight-report-text.ts'
import type { StudioInsightWorkspace } from './studio-insight-workspace.ts'

const REPORT_POLL_MS = 2500

/**
 * The report's text. A quote mark the report knows the turn of is a link to the session at that turn; a plain click on it
 * shows the turn over the report instead, so the reader keeps their place, and the link still opens in a new tab.
 */
function StudioInsightReportDocument({ agentId, markdown, references, onOpenTurn }: {
  agentId: string
  markdown: string
  references: StudioFlywheelReport['references']
  onOpenTurn(target: { sessionId: string; turn: number }): void
}) {
  const document = useMemo(() => studioInsightReportDocument(agentId, markdown, references), [agentId, markdown, references])

  // Asked before the link's own handler, which leaves a click somebody already answered alone.
  function openCitation(event: MouseEvent<HTMLDivElement>): void {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const mark = event.target instanceof Element ? event.target.closest('a.flywheel-ref') : null
    const target = mark === null ? null : studioInsightReportCitationOf(mark.textContent, references)
    if (target === null) return
    event.preventDefault()
    onOpenTurn(target)
  }

  return <div className="flywheel-doc flywheel-report" onClickCapture={openCitation}>{document}</div>
}

function StudioInsightDayReport({ workspace, day }: { workspace: StudioInsightWorkspace; day: string }) {
  const { agentId, editable, openDrawer, reload: reloadPage } = workspace
  const alert = useStudioAlert()
  const [starting, setStarting] = useState(false)
  const reading = useStudioInsightReading(useCallback(() => studioApi.flywheelReport(agentId, day), [agentId, day]), workspace.refreshKey)
  const { reload } = reading
  const answer = reading.answer
  const report = answer?.report ?? null
  const attempt = answer === null ? null : studioInsightReportAttempt(answer, starting)
  const pending = attempt?.pending ?? starting
  const waiting = attempt?.waiting ?? false

  useStudioPolling(answer !== null && isStudioInsightReportAwaited(answer), reload, REPORT_POLL_MS)

  // The header's badge was read with the page: when a later reading of the report finds the scoring process gone or back, the page reads again so the two agree.
  const served = answer?.served ?? null
  const servedBefore = useRef(served)
  useEffect(() => {
    const before = servedBefore.current
    servedBefore.current = served
    if (before !== null && served !== null && before !== served) reloadPage()
  }, [served, reloadPage])

  async function generate(expectedRevision: number): Promise<void> {
    setStarting(true)
    try {
      await studioApi.generateFlywheelReport({ agentId, day, expectedRevision })
      await reload()
    } catch (error: unknown) {
      const message = studioInsightGenerateErrorText(studioErrorCode(error), studioErrorMessage(error))
      if (message === null) await reload()
      else await alert({ title: '生成日报失败', message, tone: 'danger' })
      // Refused because no scoring process serves the agent: the badge may still show the state the page was opened in.
      if (studioErrorCode(error) === 'precondition_failed') reloadPage()
    } finally {
      setStarting(false)
    }
  }

  const generateButton = (accent: boolean) => answer !== null && attempt !== null && editable && (
    <button className={`btn ${accent ? 'btn-accent' : ''}`} disabled={pending} onClick={() => void generate(answer.latestRevision)} type="button">{attempt.action}</button>
  )

  return (
    <section className="flywheel-section">
      <StudioInsightSectionHead count={report === null ? undefined : studioInsightReportSubtitle(report)} title={`日报 · ${day}`}>
        {report !== null && generateButton(false)}
      </StudioInsightSectionHead>
      {reading.error !== null && <StudioInsightLoadError error={reading.error} onRetry={() => void reload()} />}
      {answer === null && reading.error === null && <div className="empty-surface">载入中…</div>}
      {attempt !== null && attempt.failure !== null && <div className="flywheel-notice">{attempt.failure}</div>}
      {waiting && <div className="flywheel-notice">{STUDIO_INSIGHT_REPORT_WAITING_NOTICE}</div>}
      {answer !== null && report === null && !waiting && (
        <div className="flywheel-empty">
          <p style={{ margin: '0 0 16px' }}>{pending ? '日报生成中…' : '当天还没有日报'}</p>
          {!pending && generateButton(true)}
        </div>
      )}
      {report !== null && report.markdown === null && !waiting && (
        <div className="flywheel-empty">
          <p style={{ margin: 0 }}>{pending ? '日报生成中…' : '这份日报的正文已过保留期'}</p>
        </div>
      )}
      {report !== null && report.markdown !== null && report.outdated && !pending && (
        <div className="flywheel-notice">这份日报生成以后，当天有对话重新评过分，正文里的数字可能和其他页对不上。{editable && '请重新生成。'}</div>
      )}
      {report !== null && report.markdown !== null && <StudioInsightReportDocument agentId={agentId} markdown={report.markdown} onOpenTurn={target => openDrawer({ kind: 'turn', target })} references={report.references} />}
    </section>
  )
}

/** The tab's body; another day mounts anew, so one day's report never shows under another's title. */
export function StudioInsightReportTab({ workspace }: { workspace: StudioInsightWorkspace }) {
  return <StudioInsightDayReport day={workspace.range.toDay} key={workspace.range.toDay} workspace={workspace} />
}
