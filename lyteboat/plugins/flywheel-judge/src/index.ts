/**
 * @lyteboat/flywheel-judge — the `flywheelJudge` service: it scores one ended
 * turn against the rubric of `@lyteboat/contracts/flywheel`. It builds the
 * prompt from the turn's material, calls the model through `ctx.llm`,
 * validates what comes back, and derives the scores and the verdict. It reads
 * no database and writes nothing: a judging is returned to its caller, with
 * what it cost and what a later reader needs to check it.
 * @module @lyteboat/flywheel-judge
 */

import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelAgentProfile, FlywheelJudgeOutcome, FlywheelJudgeTurnRequest } from '@lyteboat/contracts/flywheel'

/** The `flywheelJudge` service. */
export interface FlywheelJudge {
  /**
   * Judge one turn for automatic scoring. A turn that errored, or left
   * neither text nor a card, scores 0 without a model call.
   * @param request - the turn's material, the agent's capabilities and diagnosis file, and the model.
   * @param signal - aborts the model calls.
   * @returns the judging, or why there is none; it never throws for a model's failure.
   */
  evaluateTurn(request: FlywheelJudgeTurnRequest, signal: AbortSignal): Promise<FlywheelJudgeOutcome>
  /**
   * @param agentDir - an agent's directory.
   * @returns its diagnosis file, or undefined when it has none.
   * @throws when the file does not parse or fails its schema.
   */
  readAgentProfile(agentDir: string): FlywheelAgentProfile | undefined
  /**
   * @param material - how much of a turn a judging is expected to send.
   * @returns the tokens to reserve for one judging of it.
   */
  estimateTokens(material: { questionChars: number }): number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    flywheelJudge: FlywheelJudge
  }
}

export default class FlywheelJudgeService {
  constructor(_ctx: Context) {
    throw new Error('lyteboat flywheel judge: not implemented')
  }
}
