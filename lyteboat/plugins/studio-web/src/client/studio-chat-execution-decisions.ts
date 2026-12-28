/**
 * The dock's part in an ontology execution that waits for its user: the card
 * action that confirms or cancels one, the message sent for the user once the
 * decision went through, and whether a card already offers the decision, in
 * which case the dock draws no confirmation bar of its own.
 * @module @lyteboat/studio-web/client/studio-chat-execution-decisions
 */

import type { JsonValue } from '@lyteboat/contracts'
import { isStudioA2uiObject } from './studio-a2ui-binding.ts'

/** The card action that confirms or cancels an execution; the ontology's agent tools write the same name. */
export const STUDIO_EXECUTION_DECISION_ACTION = 'ontologyExecutionDecision'

/** What the user decides about a waiting execution. */
export type StudioExecutionDecision = 'confirm' | 'cancel'

/** Sent for the user after a decision, in the words a confirmation card uses, so the agent looks the result up. */
export const STUDIO_EXECUTION_FOLLOW_UP_MESSAGES: Readonly<Record<StudioExecutionDecision, string>> = {
  confirm: '我已确认，请继续',
  cancel: '这一步我不办了',
}

/** Shown when the decision was accepted and the execution still waits. */
export const STUDIO_EXECUTION_STILL_PENDING = '这一笔还在等确认，请稍后再点一次。'

/** One decision to send. */
export interface StudioExecutionDecisionRequest {
  executionId: string
  decision: StudioExecutionDecision
  /** The agent the execution belongs to; the one in conversation when the card names none. */
  agentId?: string
}

/**
 * The decision a card action's resolved arguments ask for; null when they name no execution or no decision.
 * @param args - the action's `args`, bindings resolved.
 */
export function studioExecutionDecisionIn(args: JsonValue | undefined): StudioExecutionDecisionRequest | null {
  if (!isStudioA2uiObject(args)) return null
  const { executionId, decision, agentId } = args
  if (typeof executionId !== 'string' || executionId === '') return null
  if (decision !== 'confirm' && decision !== 'cancel') return null
  return { executionId, decision, ...typeof agentId === 'string' && agentId !== '' ? { agentId } : {} }
}

function buttonActions(component: JsonValue): JsonValue[] {
  if (!isStudioA2uiObject(component) || !isStudioA2uiObject(component['component'])) return []
  const button = component['component']['Button']
  const action = isStudioA2uiObject(button) ? button['action'] : undefined
  if (Array.isArray(action)) return action
  return action === undefined || action === null ? [] : [action]
}

/**
 * Whether a card has a button that decides this execution; the card then takes the confirmation over.
 * @param payload - the `ui_data` of the card's A2UI frame.
 * @param executionId - the waiting execution.
 */
export function studioCardOffersDecision(payload: JsonValue, executionId: string): boolean {
  const components = isStudioA2uiObject(payload) && Array.isArray(payload['components']) ? payload['components'] : []
  return components.flatMap(buttonActions).some(action =>
    isStudioA2uiObject(action) && action['name'] === STUDIO_EXECUTION_DECISION_ACTION
    && isStudioA2uiObject(action['args']) && action['args']['executionId'] === executionId)
}
