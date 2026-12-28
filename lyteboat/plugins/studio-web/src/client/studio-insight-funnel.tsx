/**
 * The funnel at the top of 总览, five cells: the mean score, the requests,
 * and the turns accepted, matched, and delivered; under each, the turns that
 * did not reach the next one.
 * @module @lyteboat/studio-web/client/studio-insight-funnel
 */

import type { StudioFlywheelAlignment } from '@lyteboat/contracts/studio-flywheel'
import { studioInsightFunnelSteps, type StudioInsightFunnelStep } from './studio-insight-funnel-steps.ts'

function StudioInsightFunnelCell({ step }: { step: StudioInsightFunnelStep }) {
  return (
    <div className="flywheel-step">
      <div className="flywheel-step-k">{step.label}{step.share !== undefined && <b>{step.share}</b>}</div>
      <div className="flywheel-step-v">{step.value}{step.unit !== undefined && <small>{step.unit}</small>}</div>
      <div className={`flywheel-step-d ${step.deltaDown ? 'down' : ''}`}>{step.delta ?? '\u00a0'}</div>
      <div className="flywheel-track">{step.ratio > 0 && <i style={{ width: `${String(step.ratio * 100)}%` }} />}</div>
      <div className="flywheel-loss">
        {step.losses.map(loss => <span key={loss.label}>{loss.label} {loss.count}</span>)}
      </div>
    </div>
  )
}

/** The funnel of a span's statistics; five empty cells while they are on their way. */
export function StudioInsightFunnel({ alignment }: { alignment: StudioFlywheelAlignment | null }) {
  return (
    <div aria-busy={alignment === null ? true : undefined} className="flywheel-funnel">
      {studioInsightFunnelSteps(alignment).map(step => <StudioInsightFunnelCell key={step.label} step={step} />)}
    </div>
  )
}
