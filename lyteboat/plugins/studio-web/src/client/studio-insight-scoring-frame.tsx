/**
 * What the 业务洞察 page and the 飞轮 page do about an agent's scoring state
 * beside showing it in their head: wait for a day's scoring to end, and, for
 * an agent whose turns are not scored, say so, with the button that turns
 * scoring on for an editor.
 * @module @lyteboat/studio-web/client/studio-insight-scoring-frame
 */

import { useEffect, useRef, useState } from 'react'
import { studioApi, studioErrorCode, studioErrorMessage, studioErrorReason } from './studio-api-client.ts'
import { useStudioPolling } from './studio-call-state.ts'
import { useStudioAlert } from './studio-confirm-dialog.tsx'
import { studioFlywheelWriteErrorText } from './studio-flywheel-run-progress.ts'

const STATUS_POLL_MS = 2500

/**
 * Read a day's scoring state again while its scoring is under way, and the whole page once when it ends, so the figures on screen are the finished day's.
 * @param analysing - whether scoring jobs of the day are queued or running under a scoring process.
 * @param readStatus - reads the scoring state again.
 * @param reloadPage - reads the whole page again.
 */
export function useStudioInsightScoringWatch(analysing: boolean, readStatus: () => Promise<void>, reloadPage: () => void): void {
  const wasAnalysing = useRef(false)
  useStudioPolling(analysing, readStatus, STATUS_POLL_MS)
  useEffect(() => {
    if (analysing) wasAnalysing.current = true
    else if (wasAnalysing.current) {
      wasAnalysing.current = false
      reloadPage()
    }
  }, [analysing, reloadPage])
}

/**
 * What a page says while the agent's turns are not scored: a line above the earlier data, or, with no data at all, only that.
 * @param hasHistory - whether the agent has a day with a judged turn.
 * @param editable - whether the user may turn scoring on.
 * @param onEnabled - scoring was turned on; the page reads again.
 */
export function StudioInsightScoringOff({ agentId, agentName, hasHistory, editable, onEnabled }: { agentId: string; agentName: string; hasHistory: boolean; editable: boolean; onEnabled(): void }) {
  const alert = useStudioAlert()
  const [enabling, setEnabling] = useState(false)

  async function enable(): Promise<void> {
    setEnabling(true)
    try {
      await studioApi.setFlywheelScoring({ agentId, enabled: true })
      onEnabled()
    } catch (error: unknown) {
      await alert({ title: '开启飞轮失败', message: studioFlywheelWriteErrorText(studioErrorCode(error), studioErrorMessage(error), studioErrorReason(error)), tone: 'danger' })
    } finally {
      setEnabling(false)
    }
  }

  const enableButton = editable && <button className={`btn ${hasHistory ? '' : 'btn-accent'}`} disabled={enabling} onClick={() => void enable()} type="button">开启飞轮</button>
  if (hasHistory) return <div className="flywheel-notice flywheel-notice-action">飞轮已关闭，新对话不再分析，下面是关闭前的数据。{enableButton}</div>
  return (
    <div className="flywheel-empty-page">
      <p style={{ margin: 0 }}>{agentName}没有开启飞轮</p>
      {enableButton}
    </div>
  )
}
