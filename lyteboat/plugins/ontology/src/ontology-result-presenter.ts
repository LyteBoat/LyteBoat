/**
 * Where an agent presents an ontology tool's result: the ontology computes
 * facts only, and the agent adds cards, the model's digest, and session state
 * on top of a result.
 * @module @lyteboat/ontology/ontology-result-presenter
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { JsonValue, LyteboatResultCard, LyteboatStateDelta } from '@lyteboat/contracts'

/**
 * One ontology tool call's result, as a presenter sees it. `toolName` is
 * `ontology_discover`, `ontology_query`, or `ontology_execute`. `toolArgs`
 * are the arguments the model filled in. `result` is the result the model
 * reads, as a copy: changing it does not change the tool's result. `agent` is
 * the calling agent, whose session holds the user, the request context, and
 * the state.
 */
export interface OntologyToolOutcome {
  readonly toolName: string
  readonly toolArgs: { readonly [key: string]: JsonValue }
  readonly result: { [key: string]: JsonValue }
  readonly agent: Agent | undefined
  readonly toolCallId: string
}

/**
 * What a presenter adds to a result; the facts themselves it cannot change.
 * `cards` ride the tool result's `meta.lyteboat.cards`. `digest` replaces the
 * text the model reads; absent, the model reads the whole result.
 * `stateDelta` rides `meta.lyteboat.stateDelta`. `concludesTurn` ends the turn
 * with this result.
 */
export interface OntologyResultPresentation {
  readonly cards?: readonly LyteboatResultCard[]
  readonly digest?: string
  readonly stateDelta?: LyteboatStateDelta
  readonly concludesTurn?: boolean
}

/** An agent implements it to render cards, replace the digest, and write session state on an ontology tool's result. */
export interface OntologyResultPresenter {
  /**
   * Look at one tool call's result.
   * @returns what to add, or `undefined` to add nothing.
   */
  present(outcome: OntologyToolOutcome): Promise<OntologyResultPresentation | undefined>
}
