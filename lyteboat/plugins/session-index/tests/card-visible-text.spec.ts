/**
 * The text a person reads on a card, from its stored payload: the component
 * tree in reading order, bindings resolved against the row and the data model,
 * hidden and styling values left out, and nothing thrown for a payload that
 * is not a card.
 */
import { describe, expect, it } from 'vitest'
import type { JsonValue } from '@lyteboat/contracts'
import { cardVisibleTextOf } from '../src/card-visible-text.ts'

const component = (id: string, type: string, props: { [field: string]: JsonValue }): JsonValue => ({ id, component: { [type]: props } })
const column = (id: string, children: string[]): JsonValue => component(id, 'Column', { alignment: 'left', gap: 16, children: { explicitList: children } })
const literal = (text: string): JsonValue => ({ literalString: text })

describe('a card\'s visible text', () => {
  it('reads a nested payload from its root in reading order, whatever order the components are listed in', () => {
    const payload: JsonValue = {
      event: 'beginRendering', version: '1.0.0', surfaceId: 'summary-sess-1-abc123', rootComponentId: 'root',
      components: [
        component('caption', 'Button', { text: literal('See details'), type: 'primary', color: '#ffffff', action: { name: 'query', args: { queryMsg: 'never shown' } } }),
        component('amount', 'Text', { text: literal('293,828.93'), fontSize: '24px', fontFamily: 'PingFang SC' }),
        component('label', 'Text', { text: literal('Total (CNY)'), color: 'rgba(0, 0, 0, 0.6)' }),
        column('summary', ['label', 'amount']),
        component('panel', 'Card', { title: 'Overview', borderRadius: 'middle', children: ['summary', 'caption'] }),
        column('root', ['panel']),
      ],
    }

    const text = cardVisibleTextOf(payload)

    expect(text).toBe('Overview\nTotal (CNY)\n293,828.93\nSee details')
  })

  it('reads the data a component was handed, without its ids, colors, and links', () => {
    const payload: JsonValue = {
      rootComponentId: 'root',
      components: [
        column('root', ['shares']),
        component('shares', 'ShareList', {
          width: 100,
          rows: [
            { id: 'r1', name: 'Daily', percent: '62%', amount: 182173.94, color: '#FFB759', authorized: true, link: 'https://example.invalid/a', children: [{ name: 'Bank A', amount: '82,173.94' }] },
            { rowId: 'r2', name: 'Steady', percent: '13%', amount: 38197.76, color: 'rgb(72, 114, 214)', children: [] },
          ],
        }),
      ],
    }

    const text = cardVisibleTextOf(payload)

    expect(text.split('\n')).toEqual(['Daily', '62%', '182173.94', 'Bank A', '82,173.94', 'Steady', '13%', '38197.76'])
  })

  it('resolves a binding against the data model, by one key or by its segments, and falls back to its literal', () => {
    const payload: JsonValue = {
      rootComponentId: 'root',
      data: { 'summary.label': 'Total', holder: { name: 'Alice', accounts: [{ title: 'Savings' }] } },
      components: [
        column('root', ['flat', 'dotted', 'pointer', 'fallback', 'unbound', 'picture']),
        component('flat', 'Text', { text: { path: 'summary.label' } }),
        component('dotted', 'Text', { text: { path: 'holder.name' } }),
        component('pointer', 'Text', { text: { path: '/holder/accounts/0/title' } }),
        component('fallback', 'Text', { text: { path: 'missing', literalString: 'n/a' } }),
        component('unbound', 'Text', { text: { path: 'missing.too' } }),
        component('picture', 'Image', { url: literal('logo.png'), name: { path: 'holder.name' } }),
      ],
    }

    const text = cardVisibleTextOf(payload)

    expect(text.split('\n')).toEqual(['Total', 'Alice', 'Savings', 'n/a'])
  })

  it('repeats a row template for each row of its data source, shows the empty child for none, and leaves a hidden subtree out', () => {
    const list = (id: string, dataSource: JsonValue): JsonValue => component(id, 'List', { dataSource, child: 'row', emptyChild: 'empty' })
    const payload: JsonValue = {
      rootComponentId: 'root',
      data: { funds: [{ name: 'Fund A', rate: '3.2%' }, { name: 'Fund B', rate: '2.8%' }], none: [], secret: true },
      components: [
        column('root', ['filled', 'literal', 'vacant', 'hidden', 'shown']),
        list('filled', { path: 'funds' }),
        list('literal', ['x', 'y']),
        list('vacant', { path: 'none' }),
        column('row', ['row-name', 'row-rate', 'row-item']),
        component('row-name', 'Text', { text: { path: 'item.name' } }),
        component('row-rate', 'Tag', { text: { path: 'rate' } }),
        component('row-item', 'Text', { text: { path: 'item' } }),
        component('empty', 'Text', { text: literal('Nothing yet') }),
        component('hidden', 'Column', { hide: { path: 'secret' }, children: { explicitList: ['inside'] } }),
        component('inside', 'Text', { text: literal('not for this user') }),
        component('shown', 'Text', { hide: false, text: literal('The end') }),
      ],
    }

    const text = cardVisibleTextOf(payload)

    expect(text.split('\n')).toEqual(['Fund A', '3.2%', 'Fund B', '2.8%', 'x', 'y', 'Nothing yet', 'The end'])
  })

  it('reads every unreferenced component when the payload names no root, and ends on components that name each other', () => {
    const update: JsonValue = {
      event: 'surfaceUpdate', surfaceId: 'summary-sess-1-abc123',
      components: [component('first', 'Text', { text: literal('one') }), column('group', ['second']), component('second', 'Text', { text: literal('two') })],
    }
    const circle: JsonValue = { rootComponentId: 'a', components: [component('a', 'Card', { title: 'A', children: ['b'] }), component('b', 'Card', { title: 'B', children: ['a'] })] }

    expect(cardVisibleTextOf(update)).toBe('one\ntwo')
    expect(cardVisibleTextOf(circle)).toBe('A\nB')
  })

  it('reads the strings a payload without components holds, without what identifies it', () => {
    const payload: JsonValue = { event: 'dataModelUpdate', version: '1.0.0', surfaceId: 'summary-sess-1-abc123', data: { total: '293,828.93', owner: { id: 'u-1', name: 'Alice' }, label: { path: 'x', literalString: 'Total' } } }

    const text = cardVisibleTextOf(payload)

    expect(text.split('\n')).toEqual(['293,828.93', 'Alice', 'Total'])
  })

  it('gives no text, and does not throw, for a payload that is not a card', () => {
    const garbage: JsonValue[] = [
      null, 'just a string', 42, true, [], ['a', 'b'], {},
      { components: 'not a list' as JsonValue, event: 'beginRendering' },
      { rootComponentId: 'nowhere', components: [null, 7, 'x', { id: 3 }, { id: 'a' }, { id: 'b', component: 'Text' }, { id: 'c', component: {} }, { id: 'd', component: { Text: null } }] },
      { rootComponentId: 'a', components: [component('a', 'List', { dataSource: { path: 'rows' }, child: 5, children: { explicitList: 'none' } })] },
    ]

    const texts = garbage.map(cardVisibleTextOf)

    expect(texts).toEqual(garbage.map(() => ''))
  })
})
