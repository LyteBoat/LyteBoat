/**
 * The dialog that merges one new demand into another capability, so that two
 * labels of the same demand count as one. Editors only.
 * @module @lyteboat/studio-web/client/studio-insight-demand-merge-dialog
 */

import { useCallback, useState } from 'react'
import { studioApi, studioErrorCode, studioErrorMessage } from './studio-api-client.ts'
import { useStudioReading } from './studio-call-state.ts'
import { useStudioAlert } from './studio-confirm-dialog.tsx'
import { studioInsightMergeErrorText } from './studio-insight-error-copy.ts'
import { StudioInsightLoadError } from './studio-insight-primitives.tsx'
import type { StudioInsightWorkspace } from './studio-insight-workspace.ts'
import { StudioModal } from './studio-modal.tsx'

/**
 * @param onMerged - called once the merge is stored; the dialog does not close itself.
 */
export function StudioInsightDemandMergeDialog({ workspace, onClose, onMerged }: { workspace: StudioInsightWorkspace; onClose(): void; onMerged(): void }) {
  const { agentId, range: { fromDay, toDay } } = workspace
  const alert = useStudioAlert()
  const demands = useStudioReading(useCallback(() => studioApi.flywheelDemands(agentId, { fromDay, toDay }), [agentId, fromDay, toDay]))
  const [pickedSourceId, setPickedSourceId] = useState('')
  const [pickedTargetId, setPickedTargetId] = useState('')
  const [merging, setMerging] = useState(false)

  const candidates = demands.answer?.candidates ?? []
  const sourceId = candidates.some(candidate => candidate.capabilityId === pickedSourceId) ? pickedSourceId : candidates[0]?.capabilityId ?? ''
  const targets = (demands.answer?.mergeTargets ?? []).filter(target => target.capabilityId !== sourceId)
  const targetId = targets.some(target => target.capabilityId === pickedTargetId) ? pickedTargetId : targets[0]?.capabilityId ?? ''

  async function merge(): Promise<void> {
    setMerging(true)
    try {
      await studioApi.mergeFlywheelDemand({ agentId, sourceCapabilityId: sourceId, targetCapabilityId: targetId })
      onMerged()
    } catch (error: unknown) {
      await alert({ title: '合并失败', message: studioInsightMergeErrorText(studioErrorCode(error), studioErrorMessage(error)), tone: 'danger' })
      // The refusal means the lists on screen are stale.
      void demands.reload()
    } finally {
      setMerging(false)
    }
  }

  return (
    <StudioModal
      footer={(
        <>
          <button className="btn" onClick={onClose} type="button">取消</button>
          <button className="btn btn-accent" disabled={merging || sourceId === '' || targetId === ''} onClick={() => void merge()} type="button">合并</button>
        </>
      )}
      onClose={onClose}
      title="合并新需求"
      width={480}
    >
      {demands.error !== null && <StudioInsightLoadError error={demands.error} onRetry={() => void demands.reload()} />}
      <label className="flywheel-field">
        <span>把</span>
        <select className="flywheel-select" onChange={event => setPickedSourceId(event.target.value)} value={sourceId}>
          {candidates.map(candidate => <option key={candidate.capabilityId} value={candidate.capabilityId}>{candidate.name}</option>)}
        </select>
      </label>
      <label className="flywheel-field">
        <span>并入</span>
        <select className="flywheel-select" onChange={event => setPickedTargetId(event.target.value)} value={targetId}>
          {targets.map(target => <option key={target.capabilityId} value={target.capabilityId}>{target.name}</option>)}
        </select>
      </label>
    </StudioModal>
  )
}
