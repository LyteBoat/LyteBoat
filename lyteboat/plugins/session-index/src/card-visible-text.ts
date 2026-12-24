/**
 * The text a person reads on one A2UI card, taken from the payload the card's
 * result carried. A payload that lists components (`components`, each
 * `{ id, component: { <Type>: props } }`) is walked from its root in reading
 * order: a component's own text, then its children (`children.explicitList`),
 * then its row template (`child`) once per row of its `dataSource`, or its
 * `emptyChild` when there are no rows. A component's own text is what its text
 * fields hold, what its bindings resolve to (`{ path }` against the row, then
 * the payload's `data`, else its `literalString`), and the strings and numbers
 * of any data it was handed as a list or an object; a hidden component (`hide`)
 * and everything under it is left out. A plain string under any other field
 * styles the component and is not text. A payload with no `components` gives
 * the strings and numbers it holds. Nowhere is an id, a binding's path, a color, or
 * a link text. The payload is stored JSON nobody checked against a component
 * catalog, so anything unexpected in it is skipped, never thrown.
 * @module @lyteboat/session-index/card-visible-text
 */

import type { JsonValue } from '@lyteboat/contracts'

type CardJsonRecord = { [key: string]: JsonValue }

/** A component's plain string or number under one of these fields is text it shows. */
const CARD_TEXT_FIELDS: ReadonlySet<string> = new Set(['text', 'title', 'subtitle', 'label', 'value', 'caption', 'description', 'content', 'placeholder', 'expandText', 'foldText'])

/** A binding under one of these fields names what to draw (an image's address, an icon), not text. */
const CARD_RESOURCE_FIELDS: ReadonlySet<string> = new Set(['url', 'name'])

/** Fields that place a component, hide it, or say what a tap does. */
const CARD_STRUCTURE_FIELDS: ReadonlySet<string> = new Set(['children', 'child', 'emptyChild', 'dataSource', 'hide', 'action', 'style'])

/** The fields of an event payload that say which event it is. */
const CARD_EVENT_FIELDS: ReadonlySet<string> = new Set(['event', 'version'])

const CARD_ID_KEY = /^(?:id|type|path)$|Id$|_id$/u
const CARD_COLOR = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|hsl)a?\(.*\))$/iu
const CARD_LINK = /^[a-z][a-z0-9+.-]*:\/\//iu

function isCardRecord(value: JsonValue | undefined): value is CardJsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCardBinding(value: JsonValue | undefined): value is CardJsonRecord {
  return isCardRecord(value) && (value['path'] !== undefined || value['literalString'] !== undefined)
}

/** Every string and number under `value` that reads as text, in order. */
function collectLeafTexts(value: JsonValue | undefined, pieces: string[]): void {
  if (typeof value === 'string') {
    const text = value.trim()
    if (text !== '' && !CARD_COLOR.test(text) && !CARD_LINK.test(text)) pieces.push(value)
    return
  }
  if (typeof value === 'number') {
    pieces.push(String(value))
    return
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectLeafTexts(entry, pieces)
    return
  }
  if (!isCardRecord(value)) return
  for (const [key, entry] of Object.entries(value)) {
    if (!CARD_ID_KEY.test(key)) collectLeafTexts(entry, pieces)
  }
}

/** The value at a path of `source`: the path as one key, else its `.` or `/` segments followed one by one. */
function valueAtPath(source: CardJsonRecord, path: string): JsonValue | undefined {
  if (Object.hasOwn(source, path)) return source[path]
  let at: JsonValue | undefined = source
  for (const segment of path.split(/[./]/u).filter(part => part !== '')) {
    if (Array.isArray(at)) at = at[Number(segment)]
    else if (isCardRecord(at) && Object.hasOwn(at, segment)) at = at[segment]
    else return undefined
  }
  return at === source ? undefined : at
}

function isShown(hide: JsonValue | undefined): boolean {
  if (Array.isArray(hide)) return hide.length === 0
  if (isCardRecord(hide)) return Object.keys(hide).length === 0
  return hide === undefined || hide === null || hide === false || hide === 0 || hide === ''
}

/** The components a component lists under it (`children`, or `children.explicitList`), as the payload names them. */
function childRefsOf(props: CardJsonRecord): readonly JsonValue[] {
  const { children } = props
  const listed = isCardRecord(children) ? children['explicitList'] : children
  return Array.isArray(listed) ? listed : []
}

/** One card's components by id, in the order the payload lists them. */
function componentPropsOf(components: readonly JsonValue[]): Map<string, CardJsonRecord> {
  const propsById = new Map<string, CardJsonRecord>()
  for (const entry of components) {
    if (!isCardRecord(entry) || typeof entry['id'] !== 'string' || !isCardRecord(entry['component'])) continue
    const props = Object.values(entry['component'])[0]
    if (isCardRecord(props)) propsById.set(entry['id'], props)
  }
  return propsById
}

/** The walk of one card's component tree; one per card. */
class CardTextWalk {
  readonly pieces: string[] = []
  /** The components open on the way down, so a payload whose components name each other in a circle ends. */
  private readonly open = new Set<string>()

  constructor(private readonly propsById: ReadonlyMap<string, CardJsonRecord>, private readonly data: CardJsonRecord | undefined) {}

  visit(id: JsonValue | undefined, row: CardJsonRecord | undefined): void {
    const props = typeof id === 'string' ? this.propsById.get(id) : undefined
    if (typeof id !== 'string' || props === undefined || this.open.has(id) || !isShown(this.valueOf(props['hide'], row))) return
    this.open.add(id)
    this.ownText(props, row)
    for (const childId of childRefsOf(props)) this.visit(childId, row)
    this.rows(props, row)
    this.open.delete(id)
  }

  private ownText(props: CardJsonRecord, row: CardJsonRecord | undefined): void {
    for (const [field, held] of Object.entries(props)) {
      if (CARD_STRUCTURE_FIELDS.has(field)) continue
      if (isCardBinding(held)) {
        if (!CARD_RESOURCE_FIELDS.has(field)) collectLeafTexts(this.valueOf(held, row), this.pieces)
      } else if (typeof held === 'object' || CARD_TEXT_FIELDS.has(field)) {
        collectLeafTexts(held, this.pieces)
      }
    }
  }

  /** The row template once per row; without rows to tell, the template as it stands. */
  private rows(props: CardJsonRecord, row: CardJsonRecord | undefined): void {
    const { child, emptyChild } = props
    const rows = this.valueOf(props['dataSource'], row)
    if (!Array.isArray(rows)) return this.visit(child, row)
    if (rows.length === 0) return this.visit(emptyChild, row)
    for (const item of rows) this.visit(child, isCardRecord(item) ? item : { item })
  }

  /** What a field holds: a binding's value from the row, then the data model, else its literal; anything else as it is. */
  private valueOf(held: JsonValue | undefined, row: CardJsonRecord | undefined): JsonValue | undefined {
    if (!isCardBinding(held)) return held
    const path = held['path']
    if (typeof path !== 'string' || path === '') return held['literalString']
    const inRow = row === undefined ? undefined : valueAtPath(row, path) ?? (path.startsWith('item.') ? valueAtPath(row, path.slice('item.'.length)) : undefined)
    return inRow ?? (this.data === undefined ? undefined : valueAtPath(this.data, path)) ?? held['literalString']
  }
}

/**
 * The visible text of one card, one piece per line, in reading order.
 * @param cardPayload - the card's payload as its result carried it (`LyteboatResultCard.payload`).
 * @returns the text; empty when the payload is not an object or shows no text.
 */
export function cardVisibleTextOf(cardPayload: JsonValue): string {
  if (!isCardRecord(cardPayload)) return ''
  const pieces: string[] = []
  const { components, rootComponentId, data } = cardPayload
  if (components === undefined) {
    for (const [field, held] of Object.entries(cardPayload)) {
      if (!CARD_EVENT_FIELDS.has(field) && !CARD_ID_KEY.test(field)) collectLeafTexts(held, pieces)
    }
    return pieces.join('\n')
  }
  if (!Array.isArray(components)) return ''
  const propsById = componentPropsOf(components)
  const walk = new CardTextWalk(propsById, isCardRecord(data) ? data : undefined)
  const referenced = new Set([...propsById.values()].flatMap(props => [...childRefsOf(props), props['child'], props['emptyChild']]))
  const roots = typeof rootComponentId === 'string' && propsById.has(rootComponentId) ? [rootComponentId] : [...propsById.keys()].filter(id => !referenced.has(id))
  for (const root of roots) walk.visit(root, undefined)
  return walk.pieces.join('\n')
}
