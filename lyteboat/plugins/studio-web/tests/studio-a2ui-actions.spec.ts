/** What a click on a card does, without a browser. */
import { expect, test } from 'vitest'
import type { JsonValue } from '@lyteboat/contracts'
import { runStudioA2uiActions } from '../src/client/studio-a2ui-actions.ts'

/** What one click did, in order, and what it answered it cannot do. */
async function click(action: JsonValue, decided = true): Promise<{ did: string[]; undone: string[] }> {
  const did: string[] = []
  const undone = await runStudioA2uiActions(action, {}, {
    setPopup: (id, open) => did.push(`${open ? 'open' : 'close'} ${id}`),
    onQuery: message => did.push(`say ${message}`),
    onDecide: async ({ executionId, decision }) => {
      did.push(`${decision} ${executionId}`)
      return decided
    },
  })
  return { did, undone }
}

const CONFIRM: JsonValue = { name: 'ontologyExecutionDecision', args: { decision: 'confirm', executionId: 'e1' } }
const FOLLOW_UP: JsonValue = { name: 'query', args: { queryMsg: '我已确认，请继续' } }

test('a click runs its actions in order, those after a decision once it went through', async () => {
  expect(await click([{ name: 'openPopup', args: { popupComponentId: 'p1' } }, CONFIRM, FOLLOW_UP])).toEqual({ did: ['open p1', 'confirm e1', 'say 我已确认，请继续'], undone: [] })
  expect(await click([CONFIRM, FOLLOW_UP], false)).toEqual({ did: ['confirm e1'], undone: [] })
})

test('a click names the actions the dock cannot do when it did none of them', async () => {
  expect(await click([{ name: 'login' }, { name: 'favorite' }, { name: 'login' }])).toEqual({ did: [], undone: ['login', 'favorite'] })
  expect(await click({ name: 'query', args: { queryMsg: '' } })).toEqual({ did: [], undone: ['query'] })
})

test('a click names nothing when it did one of them, or when only tracking was left undone', async () => {
  expect(await click([{ name: 'login' }, FOLLOW_UP])).toEqual({ did: ['say 我已确认，请继续'], undone: [] })
  expect(await click([{ name: 'report' }, { name: 'popupOpenStatusChange' }])).toEqual({ did: [], undone: [] })
})
