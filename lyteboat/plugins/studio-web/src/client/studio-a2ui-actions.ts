/**
 * What a click on a card does: the actions of the clicked component run in
 * order, and the names of those the dock has no way to do are handed back when
 * it did none of them, so the click is answered instead of ignored.
 * @module @lyteboat/studio-web/client/studio-a2ui-actions
 */

import type { JsonValue } from '@lyteboat/contracts'
import { isStudioA2uiObject, studioA2uiValue, type StudioA2uiObject } from './studio-a2ui-binding.ts'
import { STUDIO_EXECUTION_DECISION_ACTION, studioExecutionDecisionIn, type StudioExecutionDecisionRequest } from './studio-chat-execution-decisions.ts'

/** What the dock can do for a card. */
interface StudioA2uiActionHandlers {
  setPopup(id: string, open: boolean): void
  onQuery(message: string): void
  /** Resolves true when the decision went through; never rejects. */
  onDecide(request: StudioExecutionDecisionRequest): Promise<boolean>
}

/** Tracking and popup notices: they have no result on the page, so leaving them undone needs no word. */
const SILENT_ACTIONS: ReadonlySet<unknown> = new Set(['report', 'popupOpenStatusChange'])

function queryMessageIn(args: JsonValue | undefined): string {
  const message = isStudioA2uiObject(args) ? args['queryMsg'] : args
  // `__detail__:` and `__channel_step__:` are one client's own commands, not messages.
  return typeof message === 'string' && !message.startsWith('__') ? message : ''
}

/**
 * Run one click's actions in order. The actions after a decision wait for it, and are dropped when it did not go through.
 * @param action - the component's `action`: one action or a list of them.
 * @param data - the card's data, which the actions' arguments are bound to.
 * @param handlers - what the dock does for each action.
 * @returns the names of the actions the dock cannot do, when it did none of the click's; empty otherwise.
 */
export async function runStudioA2uiActions(action: JsonValue | undefined, data: StudioA2uiObject, handlers: StudioA2uiActionHandlers): Promise<string[]> {
  const undone = new Set<string>()
  let done = false
  for (const one of Array.isArray(action) ? action : [action]) {
    if (!isStudioA2uiObject(one)) continue
    const { name } = one
    const args = studioA2uiValue(one['args'], null, data)
    if (name === STUDIO_EXECUTION_DECISION_ACTION) {
      const request = studioExecutionDecisionIn(args)
      if (request === null || !await handlers.onDecide(request)) return []
      done = true
    } else if (name === 'query' && queryMessageIn(args) !== '') {
      handlers.onQuery(queryMessageIn(args))
      done = true
    } else if ((name === 'openPopup' || name === 'closePopup') && isStudioA2uiObject(args) && typeof args['popupComponentId'] === 'string') {
      handlers.setPopup(args['popupComponentId'], name === 'openPopup')
      done = true
    } else if (typeof name === 'string' && !SILENT_ACTIONS.has(name)) {
      undone.add(name)
    }
  }
  return done ? [] : [...undone]
}
