/**
 * The domain catalog: the entries of an agent's domains, grouped by object,
 * as one text for the system prompt. The Chinese text is the model-facing
 * wording of the engine this is ported from (`ontology_domain_catalog.py`),
 * kept character for character so one catalog reads the same in both.
 * @module @lyteboat/ontology/ontology-domain-catalog
 */

import type { JsonValue } from '@lyteboat/contracts'
import type { OntologyDomainData, OntologyGraphNodeData } from '@lyteboat/contracts/ontology'
import { isOntologyNodeInternal, ontologyNodeInputs } from './ontology-graph.ts'
import type { OntologyGraph } from './ontology-graph.ts'

const CATALOG_ENTRY_HEADINGS: readonly (readonly [kind: string, heading: string])[] = [
  ['action', '动作'],
  ['rule', '规则'],
  ['calculation', '计算'],
]
const CATALOG_UNATTACHED_HEADING = '没有挂在对象上的入口：'
const CATALOG_GUARD_NOTE = '（读和办之前自动判）'
const CATALOG_CONFIRM_NOTE = '（提交前要用户确认）'
const CATALOG_FINDABLE_NOTE = '（不知道编号时可以用 find 按名称找）'
const SENTENCE_ENDINGS = ['。', '！', '？', '.', '；']
/** A string is not marked: the model fills a string by default. A type the table lacks is written as the field details write it. */
const INPUT_TYPE_WORDS: Readonly<Record<string, string>> = {
  string: '',
  integer: '整数',
  number: '小数',
  boolean: '是否',
  date: '日期',
  datetime: '日期时间',
  object: '对象',
}

type FieldDetail = Readonly<Record<string, JsonValue>>

function isFieldDetail(value: JsonValue | undefined): value is FieldDetail {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textOf(value: JsonValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

/** A catalog entry takes one line and the model reads ids by line; a line break in a label would split one entry. */
function onOneLine(text: string): string {
  return text.split(/\s+/u).filter(word => word !== '').join(' ')
}

function withNote(entry: string, note: string): string {
  if (note === '') return entry
  return `${entry}${SENTENCE_ENDINGS.some(ending => entry.endsWith(ending)) ? '' : '。'}${note}`
}

function renderCatalogEntry(node: OntologyGraphNodeData): string {
  let entry = node.nodeId
  if (node.label !== '') entry += ` ${onOneLine(node.label)}`
  if (node.aliases.length > 0) entry += `（别名：${node.aliases.map(onOneLine).join('、')}）`
  if (node.description !== '') entry += `：${node.description}`
  return entry
}

function renderLinks(graph: OntologyGraph, objectNode: OntologyGraphNodeData): string {
  const links: string[] = []
  for (const edge of graph.outgoingEdges(objectNode.nodeId, ['has_link'])) {
    const link = graph.node(edge.targetId)
    if (link === undefined || isOntologyNodeInternal(link)) continue
    const targetId = textOf(link.detail['target'])
    const target = graph.node(targetId)
    const targetName = target !== undefined && target.label !== '' ? onOneLine(target.label) : targetId
    links.push(`${link.name} → ${targetName}${link.detail['many'] === true ? '（多个）' : ''}`)
  }
  return links.join('；')
}

/**
 * One input as `name（description，type or choices，可选）`; a value that is
 * another model has its fields expanded. `expanded` remembers the models this
 * entry already expanded and the field each first appeared under: the same
 * model again is written `同 <that field>`.
 */
function renderInput(field: FieldDetail, expanded: Map<string, string>): string {
  const name = textOf(field['name'])
  const description = onOneLine(textOf(field['description']))
  const choices = Array.isArray(field['choices']) ? field['choices'].map(String) : []
  const typeText = textOf(field['type'])
  const many = field['many'] === true
  const nested = Array.isArray(field['fields']) ? field['fields'].filter(isFieldDetail) : undefined
  const reference = field['reference']
  const notes = [description]
  if (nested !== undefined) {
    const each = many ? '每项' : ''
    const modelKey = JSON.stringify([typeText, ...nested.map(item => item['name'])])
    const firstName = expanded.get(modelKey) ?? name
    expanded.set(modelKey, firstName)
    if (many) notes.push('多项')
    notes.push(firstName !== name ? `${each}同 ${firstName}` : `${each}填：${nested.map(item => renderInput(item, expanded)).join('、')}`)
  } else if (isFieldDetail(reference)) {
    notes.push(`填${textOf(reference['id_label'])}`)
    if (many) notes.push('多个')
  } else {
    if (choices.length === 0) {
      notes.push(INPUT_TYPE_WORDS[typeText] ?? typeText)
    } else if (!choices.every(choice => description.includes(choice))) {
      // A description that already explains each choice ("home 送到家 / pickup 自提") is not followed by the list again.
      const others = choices.slice(0, -1)
      const last = choices[choices.length - 1] ?? ''
      notes.push(others.length > 0 ? `${others.join('、')} 或 ${last}` : last)
    }
    if (many) notes.push('多个')
  }
  if (field['required'] !== true) notes.push('可选')
  const written = notes.filter(note => note !== '')
  return written.length > 0 ? `${name}（${written.join('，')}）` : name
}

/** The inputs a caller gives this entry: an action's fields, a rule's or a calculation's merged input table. */
function renderInputs(node: OntologyGraphNodeData): string {
  const fields = ontologyNodeInputs(node).filter(isFieldDetail)
  if (fields.length === 0) return ''
  const expanded = new Map<string, string>()
  return `输入：${fields.map(field => renderInput(field, expanded)).join('、')}`
}

/** What ends an entry's line: its inputs, and how the engine treats it. */
function entryNote(node: OntologyGraphNodeData): string {
  // A guard rule takes no caller input, so its mark never meets 输入.
  if (node.detail['guard'] === true) return CATALOG_GUARD_NOTE
  return `${renderInputs(node)}${node.detail['confirm'] === true ? CATALOG_CONFIRM_NOTE : ''}`
}

function renderCatalogDomain(graph: OntologyGraph, domain: OntologyDomainData): string {
  const objects = graph.nodesOf(['object'], domain.name).filter(node => !isOntologyNodeInternal(node))
  const entriesByObject = new Map<string, string[]>(objects.map(node => [node.nodeId, []]))
  const unattached: string[] = []
  for (const [kind, heading] of CATALOG_ENTRY_HEADINGS) {
    for (const node of graph.nodesOf([kind], domain.name)) {
      if (isOntologyNodeInternal(node)) continue
      const line = `  ${heading} ${withNote(renderCatalogEntry(node), entryNote(node))}`
      const owner = graph.outgoingEdges(node.nodeId, ['applies_to']).map(edge => entriesByObject.get(edge.targetId)).find(entries => entries !== undefined)
      ;(owner ?? unattached).push(line)
    }
  }
  const heading = domain.label !== '' ? `${onOneLine(domain.label)} ${domain.name}` : domain.name
  const lines = [`【${heading}】${domain.description}`]
  for (const node of objects) {
    const idLabel = onOneLine(textOf(node.detail['id_label']))
    const idNote = idLabel !== '' ? `subject_id 填${idLabel}` : ''
    const findableNote = node.detail['findable'] === true ? CATALOG_FINDABLE_NOTE : ''
    lines.push(`对象 ${withNote(renderCatalogEntry(node), `${idNote}${findableNote}`)}`)
    const links = renderLinks(graph, node)
    if (links !== '') lines.push(`  关系 ${links}`)
    lines.push(...entriesByObject.get(node.nodeId) ?? [])
  }
  if (unattached.length > 0) lines.push(CATALOG_UNATTACHED_HEADING, ...unattached)
  return lines.join('\n')
}

/**
 * List the objects of some domains and the entries on them, the domains in
 * the order given. One paragraph per domain, a blank line between; the
 * paragraph opens with the domain's heading (`【订单 order】…`, or `【order】…`
 * without a label). Each object is a group: the object's line says what its
 * id is called and marks one that can be found by name; indented under it,
 * its links, then the actions, rules, and calculations on it, one entry per
 * line, opening with the kind and the id, with the label, aliases, one
 * sentence, and the inputs a call gives (the merged input table, so what an
 * upstream calculation or rule needs is in it). A guard rule's line ends with
 * 读和办之前自动判, an action that waits for the user with 提交前要用户确认. Entries on
 * no object of the domain form a last group. Business dictionary entries are
 * many and are not listed; internal nodes are not shown to the model.
 * @param graph - the compiled graph.
 * @param domainNames - the domains to list.
 * @returns the catalog text.
 * @throws when a name is not a domain of the graph.
 */
export function renderOntologyDomainCatalog(graph: OntologyGraph, domainNames: readonly string[]): string {
  const domains = new Map(graph.domains.map(domain => [domain.name, domain]))
  const unknownNames = domainNames.filter(name => !domains.has(name))
  if (unknownNames.length > 0) {
    throw new Error(`图上没有领域 ${unknownNames.join('、')}，图上的领域有：${[...domains.keys()].join('、') || '（一个都没有）'}`)
  }
  return domainNames.flatMap((name) => {
    const domain = domains.get(name)
    return domain === undefined ? [] : [renderCatalogDomain(graph, domain)]
  }).join('\n\n')
}
