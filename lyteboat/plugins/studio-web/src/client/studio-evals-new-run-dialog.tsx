/**
 * The dialog that starts a run over every case of an agent: the mode, real
 * (the agent calls its model and the sessions are recorded) or replay (a
 * recorded real run played back without a model), and for a replay the run to
 * play back, one of the agent's real runs with results, newest first. A
 * refusal (another run already running, …) stays in the dialog.
 * @module @lyteboat/studio-web/client/studio-evals-new-run-dialog
 */

import { useMemo, useState } from 'react'
import type { StudioEvalRun, StudioEvalRunRequest } from '@lyteboat/contracts/studio'
import { studioApi, studioErrorMessage } from './studio-api-client.ts'
import { formatStudioEvalAge, studioEvalRunWritten } from './studio-evals-format.ts'
import { StudioEvalsPlayIcon } from './studio-evals-icons.tsx'
import { StudioEvalsErrorCallout } from './studio-evals-primitives.tsx'
import { StudioModal } from './studio-modal.tsx'

/** `onStarted` gets the run the Studio started. */
export function StudioEvalsNewRunDialog({ agentId, runs, onClose, onStarted }: {
  agentId: string
  runs: readonly StudioEvalRun[]
  onClose(): void
  onStarted(run: StudioEvalRun): void
}) {
  const recorded = useMemo(() => runs.filter(run => run.mode === 'real' && studioEvalRunWritten(run)), [runs])
  const [mode, setMode] = useState<StudioEvalRunRequest['mode']>('real')
  const [picked, setPicked] = useState('')
  // The runs may be read, or finish, while the dialog is open.
  const from = recorded.some(run => run.runId === picked) ? picked : recorded[0]?.runId ?? ''
  const [launching, setLaunching] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  const launch = async (): Promise<void> => {
    setLaunching(true)
    setRefusal(null)
    try {
      onStarted(await studioApi.startEvalRun(mode === 'real' ? { agentId, mode } : { agentId, mode, from }))
    } catch (error: unknown) {
      setRefusal(studioErrorMessage(error))
      setLaunching(false)
    }
  }

  return (
    <StudioModal
      footer={(
        <>
          <button className="btn" disabled={launching} onClick={onClose} type="button">取消</button>
          <button className="btn btn-accent" disabled={launching || (mode === 'replay' && from === '')} onClick={() => void launch()} type="button">
            <StudioEvalsPlayIcon /> {launching ? '启动中…' : '开始运行'}
          </button>
        </>
      )}
      onClose={onClose}
      title="新建运行"
      width={600}
    >
      <div className="evals-field">
        <span className="evals-field-label">模式</span>
        <select aria-label="模式" className="evals-select" onChange={event => setMode(event.target.value === 'replay' ? 'replay' : 'real')} value={mode}>
          <option value="real">真实：调用模型，录下会话</option>
          <option value="replay">重放：回放一次真实运行，不调用模型</option>
        </select>
      </div>
      {mode === 'replay' && (
        <div className="evals-field">
          <span className="evals-field-label">重放来源</span>
          <select aria-label="重放来源" className="evals-select" disabled={recorded.length === 0} onChange={event => setPicked(event.target.value)} value={from}>
            {recorded.length === 0 && <option value="">没有可以重放的真实运行</option>}
            {recorded.map(run => (
              <option key={run.runId} value={run.runId}>{run.runId} · 通过 {run.cases.passed} / {run.cases.total ?? 0} · {formatStudioEvalAge(run.startedAt)}</option>
            ))}
          </select>
        </div>
      )}
      {refusal !== null && <StudioEvalsErrorCallout label="没有启动" message={refusal} />}
    </StudioModal>
  )
}
