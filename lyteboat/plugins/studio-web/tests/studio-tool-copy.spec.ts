import { expect, test } from 'vitest'
import { studioToolParameters } from '../src/client/studio-tool-copy.ts'

test('a tool shows the schemas of its parameters, without the object schema around them', () => {
  const orderId = { type: 'string', description: '订单号' }

  const { count, text } = studioToolParameters({ parameters: { type: 'object', properties: { order_id: orderId }, required: ['order_id'] } })

  expect(count).toBe(1)
  expect(JSON.parse(text)).toEqual({ order_id: orderId })
})

test.each([{ type: 'object', properties: {} }, { type: 'object' }, {}])('a tool without parameters (%j) shows none', (parameters) => {
  expect(studioToolParameters({ parameters })).toEqual({ count: 0, text: '' })
})
