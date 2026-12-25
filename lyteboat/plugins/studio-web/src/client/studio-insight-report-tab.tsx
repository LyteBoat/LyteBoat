/**
 * The 业务洞察 page's 日报: the report of the range's last day, its quotes
 * linked to the turns they cite, the attempt that is pending or failed, and,
 * for an editor, writing it again. A pending attempt is read again until it
 * ends; a failed one is shown with its reason and never waited for.
 * @module @lyteboat/studio-web/client/studio-insight-report-tab
 */

import { useCallback, useMemo, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import { Link } from 'react-router-dom'
import remarkGfm from 'remark-gfm'
import type { StudioFlywheelReport } from '@lyteboat/contracts/studio-flywheel'
import { studioApi, studioErrorCode, studioErrorMessage } from './studio-api-client.ts'
import { useStudioPolling } from './studio-call-state.ts'
import { useStudioAlert } from './studio-confirm-dialog.tsx'
import { studioInsightGenerateErrorText } from './studio-insight-error-copy.ts'
import { studioInsightTurnPath } from './studio-insight-format.ts'
import { StudioInsightLoadError, StudioInsightSectionHead } from './studio-insight-primitives.tsx'
import { useStudioInsightReading } from './studio-insight-reading.ts'
import { studioInsightReportAttempt, studioInsightReportMarkOf, studioInsightReportMarkdown, studioInsightReportSubtitle } from './studio-insight-report-text.ts'
import type { StudioInsightWorkspace } from './studio-insight-workspace.ts'

const REPORT_POLL_MS = 2500
const REMARK_PLUGINS = [remarkGfm]

/** The report's text; a quote mark the report knows the turn of opens the session at that turn. */
function StudioInsightReportDocument({ agentId, markdown, references }: { agentId: string; markdown: string; references: StudioFlywheelReport['references'] }) {
  const components = useMemo((): Components => ({
    a: ({ href, children }) => {
      const mark = studioInsightReportMarkOf(href)
      const reference = mark === null ? undefined : references.find(candidate => candidate.ref === mark)
      if (reference !== undefined) return <Link className="flywheel-ref" to={studioInsightTurnPath(agentId, reference.sessionId, reference.turn)}>[{reference.ref}]</Link>
      return <a href={href} rel="noreferrer" target="_blank">{children}</a>
    },
  }), [agentId, references])
  const text = useMemo(() => studioInsightReportMarkdown(markdown, references), [markdown, references])
  return (
    <div className="flywheel-doc flywheel-report">
      <ReactMarkdown components={components} remarkPlugins={REMARK_PLUGINS}>{text}</ReactMarkdown>
    </div>
  )
}

function StudioInsightDayReport({ workspace, day }: { workspace: StudioInsightWorkspace; day: string }) {
  const { agentId, editable } = workspace
  const alert = useStudioAlert()
  const [starting, setStarting] = useState(false)
  const reading = useStudioInsightReading(useCallback(() => studioApi.flywheelReport(agentId, day), [agentId, day]), workspace.refreshKey)
  const { reload } = reading
  const answer = reading.answer
  const report = answer?.report ?? null
  const attempt = answer === null ? null : studioInsightReportAttempt(answer, starting)
  const pending = attempt?.pending ?? starting

  useStudioPolling(answer?.attempt?.status === 'pending', reload, REPORT_POLL_MS)

  async function generate(expectedRevision: number): Promise<void> {
    setStarting(true)
    try {
      await studioApi.generateFlywheelReport({ agentId, day, expectedRevision })
      await reload()
    } catch (error: unknown) {
      const message = studioInsightGenerateErrorText(studioErrorCode(error), studioErrorMessage(error))
      if (message === null) await reload()
      else await alert({ title: '生成日报失败', message, tone: 'danger' })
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
      {attempt !== null && attempt.failure !== null && <div className="flywheel-notice">{attempt.failure}</div>}
      {answer !== null && report === null && (
        <div className="flywheel-empty">
          <p style={{ margin: '0 0 16px' }}>{pending ? '日报生成中…' : '当天还没有日报'}</p>
          {!pending && generateButton(true)}
        </div>
      )}
      {report !== null && report.markdown === null && (
        <div className="flywheel-empty">
          <p style={{ margin: 0 }}>{pending ? '日报生成中…' : '这份日报的正文已过保留期'}</p>
        </div>
      )}
      {report !== null && report.markdown !== null && report.outdated && !pending && (
        <div className="flywheel-notice">这份日报生成以后，当天有对话重新评过分，正文里的数字可能和其他页对不上。{editable && '请重新生成。'}</div>
      )}
      {report !== null && report.markdown !== null && <StudioInsightReportDocument agentId={agentId} markdown={report.markdown} references={report.references} />}
    </section>
  )
}

/** The tab's body; another day mounts anew, so one day's report never shows under another's title. */
export function StudioInsightReportTab({ workspace }: { workspace: StudioInsightWorkspace }) {
  return <StudioInsightDayReport day={workspace.range.toDay} key={workspace.range.toDay} workspace={workspace} />
}
