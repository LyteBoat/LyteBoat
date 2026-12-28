/**
 * The Chinese names, families, and order of the definition kinds and the
 * edges. A kind the host adds later is not in the table and shows under its
 * own name, in a neutral style.
 * @module @lyteboat/studio-web/client/studio-ontology-vocabulary
 */

import type { StudioOntologyPageNode, StudioOntologyBusinessDictionaryValue } from '@lyteboat/contracts/studio'

type StudioOntologyKindFamily = 'object' | 'logic' | 'action' | 'business-dictionary' | 'io'

interface StudioOntologyKindEntry {
  label: string
  family: StudioOntologyKindFamily
}

const STUDIO_ONTOLOGY_KINDS: Record<string, StudioOntologyKindEntry> = {
  object: { label: '对象', family: 'object' },
  business_dictionary: { label: '业务字典', family: 'business-dictionary' },
  calculation: { label: '计算', family: 'logic' },
  rule: { label: '规则', family: 'logic' },
  action: { label: '动作', family: 'action' },
  provider: { label: '数据源', family: 'io' },
  gateway: { label: '业务接口', family: 'io' },
}

const STUDIO_ONTOLOGY_KIND_ORDER = Object.keys(STUDIO_ONTOLOGY_KINDS)

export function studioOntologyKindLabel(kind: string): string {
  return STUDIO_ONTOLOGY_KINDS[kind]?.label ?? kind
}

export function studioOntologyKindFamily(kind: string): StudioOntologyKindFamily {
  return STUDIO_ONTOLOGY_KINDS[kind]?.family ?? 'io'
}

export function compareStudioOntologyKinds(a: string, b: string): number {
  const rank = (kind: string) => {
    const index = STUDIO_ONTOLOGY_KIND_ORDER.indexOf(kind)
    return index < 0 ? STUDIO_ONTOLOGY_KIND_ORDER.length : index
  }
  return rank(a) - rank(b) || a.localeCompare(b)
}

type StudioOntologyLineStyle = 'link' | 'require' | 'own' | 'read' | 'io'

interface StudioOntologyEdgeEntry {
  label: string
  line: StudioOntologyLineStyle
}

const STUDIO_ONTOLOGY_EDGES: Record<string, StudioOntologyEdgeEntry> = {
  applies_to: { label: '作用于', line: 'own' },
  requires: { label: '必须过', line: 'require' },
  reads: { label: '读', line: 'read' },
  submits_to: { label: '提交给', line: 'io' },
  links_to: { label: '指向', line: 'link' },
  serves: { label: '供数', line: 'io' },
}

/** The order of the sections when the detail panel groups by edge. */
export const STUDIO_ONTOLOGY_EDGE_ORDER = Object.keys(STUDIO_ONTOLOGY_EDGES)

export function studioOntologyEdgeLabel(kind: string): string {
  return STUDIO_ONTOLOGY_EDGES[kind]?.label ?? kind
}

export function studioOntologyLineStyle(kind: string): StudioOntologyLineStyle {
  return STUDIO_ONTOLOGY_EDGES[kind]?.line ?? 'require'
}

export const STUDIO_ONTOLOGY_LINE_LEGEND: Array<{ line: StudioOntologyLineStyle; label: string }> = [
  { line: 'link', label: '指向' },
  { line: 'require', label: '必须过' },
  { line: 'own', label: '作用于' },
  { line: 'read', label: '读' },
  { line: 'io', label: '供数、提交给' },
]

const STUDIO_ONTOLOGY_FIELD_TYPES: Record<string, string> = {
  str: '文字', int: '整数', float: '小数', Decimal: '小数', bool: '是否', date: '日期', datetime: '时间',
}

/** A field type's Chinese wording; several accepted types are joined with 「或」, one not in the table keeps its name. */
export function studioOntologyFieldTypeLabel(type: string): string {
  return [...new Set(type.split(' | ').map(name => STUDIO_ONTOLOGY_FIELD_TYPES[name] ?? name))].join('或')
}

export function studioOntologyBusinessDictionaryText(businessDictionary: StudioOntologyBusinessDictionaryValue): string {
  if (!businessDictionary.scalar) return '一组值'
  return businessDictionary.unit ? `${businessDictionary.text} ${businessDictionary.unit}` : businessDictionary.text
}

/** What follows the kind in the small line under a name: a business dictionary entry's value, or the domain of a definition from another domain. */
export function studioOntologyNodeTrail(node: StudioOntologyPageNode, foreign: boolean): string {
  if (foreign) return `${node.domainLabel}领域`
  return node.businessDictionary ? studioOntologyBusinessDictionaryText(node.businessDictionary) : ''
}
