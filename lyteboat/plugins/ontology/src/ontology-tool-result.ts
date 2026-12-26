/**
 * What the three ontology tools share on the way out: who the current user
 * is, the value a tool returns (the whole result, the text the model reads,
 * and the page's metadata), and the presenter's turn to add to it.
 * @module @lyteboat/ontology/ontology-tool-result
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue, LyteboatRequestOwner, LyteboatResultMeta } from '@lyteboat/contracts'
import { ontologyActorOf } from './ontology-actor.ts'
import type { OntologyActor } from './ontology-actor.ts'
import type { OntologyResultPresenter } from './ontology-result-presenter.ts'

// An evidence's digest and time serve the engine and debugging; the model has no use for them.
const FIELDS_HIDDEN_FROM_MODEL: readonly string[] = ['value_digest', 'observed_at', 'knowledge_sources']

/** The part of `@lyteboat/request-context` the tools read: who owns the session and what its requests carried. */
export interface OntologyRequestContextReader {
  ownerOf(agent: Agent): LyteboatRequestOwner | null
  contextOf(agent: Agent): { [key: string]: JsonValue }
}

/** Where a tool reports a presenter that failed. */
export interface OntologyToolLogger {
  warn(message: string): void
}

/**
 * The current user of a tool call: the owner of the calling agent's session, with the request context the session carries.
 * @param agent - the calling agent.
 * @param requestContext - the request context service.
 * @returns the actor, or `undefined` when there is no calling agent or no request named an owner.
 */
export function ontologyActorOfAgent(agent: Agent | undefined, requestContext: OntologyRequestContextReader): OntologyActor | undefined {
  if (agent === undefined) return undefined
  const owner = requestContext.ownerOf(agent)
  return owner === null ? undefined : ontologyActorOf(owner.id, String(agent.session.id), requestContext.contextOf(agent))
}

/**
 * The result without the fields the model has no use for.
 * @param toolResult - a tool's whole result.
 * @returns a copy without `value_digest`, `observed_at`, and `knowledge_sources`, at any depth.
 */
function withoutOntologyHiddenFields(toolResult: JsonValue): JsonValue {
  if (Array.isArray(toolResult)) return toolResult.map(withoutOntologyHiddenFields)
  if (typeof toolResult !== 'object' || toolResult === null) return toolResult
  return Object.fromEntries(Object.entries(toolResult).filter(([key]) => !FIELDS_HIDDEN_FROM_MODEL.includes(key)).map(([key, inner]) => [key, withoutOntologyHiddenFields(inner)]))
}

/**
 * The text the model reads for a result: the result without its hidden fields, as JSON.
 * @param toolResult - a tool's whole result.
 * @returns the JSON text.
 */
export function ontologyResultTextForModel(toolResult: JsonValue): string {
  return JSON.stringify(withoutOntologyHiddenFields(toolResult))
}

/** What an ontology tool returns: the whole result, the text the model reads, and the `lyteboat` part of the result's presentation meta. */
export type OntologyToolValue = { result: JsonValue; digest: string; meta: JsonValue }

/** The output every ontology tool declares: the digest for the model, the meta where pages read it. */
export const ONTOLOGY_TOOL_OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      result: { type: 'json', required: true },
      digest: { type: 'string', required: true },
      meta: { type: 'json', required: true },
    },
  },
  render: (_args: unknown, toolValue: { digest: string }) => [{ type: 'text' as const, text: toolValue.digest }],
  presentationMeta: (_args: unknown, toolValue: { meta: JsonValue }): JsonValue => ({ lyteboat: toolValue.meta }),
} as const

/** One tool call, as {@link presentedOntologyToolValue} hands it to the presenter. */
interface OntologyToolCall {
  readonly toolName: string
  readonly toolArgs: { readonly [key: string]: JsonValue }
  readonly exec: ToolRunContext
  readonly presenter?: OntologyResultPresenter | undefined
  readonly logger?: OntologyToolLogger | undefined
}

/**
 * Turn a tool's result into the value it returns, and let the presenter add
 * to it. The presenter gets a copy of what the model reads and cannot change
 * the result. When it throws, the value is returned as without a presenter:
 * a card that fails to render must not lose the facts that were found.
 * @param toolCall - the tool, its arguments, its run context, and the agent's presenter if any.
 * @param toolResult - the tool's whole result.
 * @param resultMeta - what the tool itself puts in the result's `meta.lyteboat` (an execution waiting for its user).
 * @returns the tool's value.
 */
export async function presentedOntologyToolValue(toolCall: OntologyToolCall, toolResult: { [key: string]: JsonValue }, resultMeta: LyteboatResultMeta = {}): Promise<OntologyToolValue> {
  const forModel = withoutOntologyHiddenFields(toolResult)
  const unpresented: OntologyToolValue = { result: toolResult, digest: JSON.stringify(forModel), meta: { ...resultMeta } }
  if (toolCall.presenter === undefined || typeof forModel !== 'object' || forModel === null || Array.isArray(forModel)) return unpresented
  let presentation: Awaited<ReturnType<OntologyResultPresenter['present']>>
  try {
    presentation = await toolCall.presenter.present({
      toolName: toolCall.toolName,
      toolArgs: toolCall.toolArgs,
      result: structuredClone(forModel),
      agent: toolCall.exec.agent,
      toolCallId: String(toolCall.exec.callId),
    })
  } catch (thrown) {
    toolCall.logger?.warn(`lyteboat ontology: presenting the result of ${toolCall.toolName} failed, returned as without a presenter: ${thrown instanceof Error ? thrown.name : typeof thrown}`)
    return unpresented
  }
  if (presentation === undefined) return unpresented
  if (presentation.concludesTurn === true) toolCall.exec.concludeTurn()
  const cards = [...resultMeta.cards ?? [], ...presentation.cards ?? []]
  return {
    result: toolResult,
    digest: presentation.digest ?? unpresented.digest,
    meta: {
      ...resultMeta,
      ...cards.length > 0 ? { cards } : {},
      ...presentation.stateDelta === undefined ? {} : { stateDelta: presentation.stateDelta },
    },
  }
}
