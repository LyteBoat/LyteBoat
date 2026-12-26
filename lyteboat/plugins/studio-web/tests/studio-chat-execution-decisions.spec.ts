/**
 * The dock's part in a waiting ontology execution, without a browser: the
 * decision a card action asks for, whether a card offers it, and the waiting
 * executions a turn's facts carry.
 */
import { describe, expect, test } from 'vitest'
import type { JsonValue } from '@lyteboat/contracts'
import type { OntologyPendingConfirmation } from '@lyteboat/contracts/ontology'
import type { StudioTimelineItem } from '@lyteboat/contracts/studio'
import { studioCardOffersDecision, studioExecutionDecisionIn } from '../src/client/studio-chat-execution-decisions.ts'
import { studioChatTurnFacts } from '../src/client/studio-chat-messages.ts'

const CONFIRM: JsonValue = { name: 'ontologyExecutionDecision', args: { decision: 'confirm', executionId: 'e1', agentId: 'order_desk' } }
const FOLLOW_UP: JsonValue = { name: 'query', args: { queryMsg: '我已确认，请继续' } }

function cardWithButton(action: JsonValue): JsonValue {
  return { event: 'beginRendering', surfaceId: 'confirm-e1', rootComponentId: 'button-1', components: [{ id: 'button-1', component: { Button: { action } } }] }
}

describe('a card action\'s decision', () => {
  test('studioExecutionDecisionIn reads the execution, the decision, and the agent the card names', () => {
    expect(studioExecutionDecisionIn({ decision: 'confirm', executionId: 'e1', agentId: 'order_desk' })).toEqual({ executionId: 'e1', decision: 'confirm', agentId: 'order_desk' })
    expect(studioExecutionDecisionIn({ decision: 'cancel', executionId: 'e1' })).toEqual({ executionId: 'e1', decision: 'cancel' })
  })

  test('studioExecutionDecisionIn returns null when the execution or the decision is missing', () => {
    expect(studioExecutionDecisionIn({ decision: 'confirm' })).toBeNull()
    expect(studioExecutionDecisionIn({ decision: 'maybe', executionId: 'e1' })).toBeNull()
    expect(studioExecutionDecisionIn('e1')).toBeNull()
  })
})

describe('a card that offers the decision', () => {
  test('studioCardOffersDecision finds a button for the same execution', () => {
    const card = cardWithButton([CONFIRM, FOLLOW_UP])

    expect(studioCardOffersDecision(card, 'e1')).toBe(true)
    expect(studioCardOffersDecision(card, 'e2')).toBe(false)
  })

  test('studioCardOffersDecision does not count a card whose buttons only send a message', () => {
    expect(studioCardOffersDecision(cardWithButton(FOLLOW_UP), 'e1')).toBe(false)
    expect(studioCardOffersDecision('请确认', 'e1')).toBe(false)
  })
})

describe('a turn\'s waiting executions', () => {
  const pending = (executionId: string, notices: string[] = []): OntologyPendingConfirmation =>
    ({ executionId, action: 'cancel_order', actionLabel: '取消订单', subjectId: 'o1', params: {}, notices })
  const tool = (seq: number, turn: number, pendingConfirmation?: OntologyPendingConfirmation): StudioTimelineItem => ({
    kind: 'tool', seq, turn, time: seq, callId: `c${String(seq)}`, name: 'execute_action', arguments: {}, isError: false, cards: [], pruned: false,
    ...pendingConfirmation === undefined ? {} : { pendingConfirmation },
  })

  test('studioChatTurnFacts lists each waiting execution of the turn once, as its last tool result left it', () => {
    const items = [tool(1, 1, pending('old')), tool(2, 2, pending('e1')), tool(3, 2), tool(4, 2, pending('e1', ['库存只剩 1 件'])), tool(5, 2, pending('e2'))]

    expect(studioChatTurnFacts(items, 2).pendingConfirmations).toEqual([pending('e1', ['库存只剩 1 件']), pending('e2')])
  })

  test('studioChatTurnFacts carries no list when the turn left nothing waiting', () => {
    expect(studioChatTurnFacts([tool(1, 1)], 1)).toEqual({})
  })
})
