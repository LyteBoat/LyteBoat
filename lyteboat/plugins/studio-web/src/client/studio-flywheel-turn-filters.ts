/**
 * 对话明细's conditions as its URL holds them. The query's keys are the names
 * of `FlywheelTurnFilter` (a flag is `1`), written by
 * `studioFlywheelTurnFilterQuery`; this module reads them back, lists what
 * each select offers, and names the conditions in force as tags. A key the
 * filter does not have, or a value a key does not take, is dropped.
 * @module @lyteboat/studio-web/client/studio-flywheel-turn-filters
 */

import type { FlywheelFunnelStage, FlywheelInsightAnomaly, FlywheelReviewLinkFilter, FlywheelTurnFilter, FlywheelVerification } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelAlignment } from '@lyteboat/contracts/studio-flywheel'
import { STUDIO_FLYWHEEL_QUALITY_LABELS } from './studio-flywheel-labels.ts'
import { STUDIO_SCORING_VERDICT_LABELS } from './studio-flywheel-scoring.ts'
import { studioFlywheelTurnFilterQuery } from './studio-flywheel-workspace.ts'
import { STUDIO_INSIGHT_ANOMALY_LABELS } from './studio-insight-format.ts'

type StudioFlywheelTurnFilterKey = keyof FlywheelTurnFilter

/** Every condition's key, in the order the tags list those no select offers. */
const FILTER_KEY_ORDER = {
  capabilityId: 0,
  priorCapabilityId: 1,
  quality: 2,
  stage: 3,
  clarification: 4,
  contextLoss: 5,
  newDemand: 6,
  demandCapabilityId: 7,
  handoff: 8,
  outcome: 9,
  position: 10,
  anomaly: 11,
  notAnomaly: 12,
  verification: 13,
  review: 14,
  search: 15,
} as const satisfies Record<StudioFlywheelTurnFilterKey, number>

const FILTER_KEYS = Object.keys(FILTER_KEY_ORDER)

const STAGE_LABELS: Readonly<Record<FlywheelFunnelStage, string>> = {
  rejected: '未受理',
  run_error: '运行报错',
  new_demand: '新需求',
  unmatched: '没有对应能力',
  context_loss: '上下文丢失',
  clarifying: '澄清未完成',
  low_score: '低分',
  delivered: '有效交付',
}

const OUTCOME_LABELS: Readonly<Record<NonNullable<FlywheelTurnFilter['outcome']>, string>> = { rejected: '未受理', run_error: '运行报错' }

const POSITION_LABELS: Readonly<Record<NonNullable<FlywheelTurnFilter['position']>, string>> = { first: '首轮', followup: '后续轮' }

const VERIFICATION_LABELS: Readonly<Record<FlywheelVerification, string>> = { verified: '核验：已核验', light_only: '核验：未做数值核验', verification_failed: '异常：数值核验失败' }

const REVIEW_LABELS: Readonly<Record<FlywheelReviewLinkFilter, string>> = { ...STUDIO_SCORING_VERDICT_LABELS, pending: '待确认', none: '没有深度评审' }

/** One choice of a select: what it is called and the conditions it stands for. */
export interface StudioFlywheelTurnFilterOption {
  id: string
  label: string
  filter: FlywheelTurnFilter
}

/** A condition in force, as a tag: its text and the keys removing it takes out of the URL. */
interface StudioFlywheelTurnFilterTag {
  keys: StudioFlywheelTurnFilterKey[]
  label: string
}

function isLabelled<T extends string>(labels: Readonly<Record<T, string>>, value: string): value is T {
  return Object.hasOwn(labels, value)
}

/**
 * @param params - 对话明细's query.
 * @returns the conditions it names; a flag counts only as `1`, a blank text as absent, and a value its key does not take is left out.
 */
export function studioFlywheelTurnFilterOf(params: URLSearchParams): FlywheelTurnFilter {
  const textOf = (key: StudioFlywheelTurnFilterKey): string | undefined => {
    const text = params.get(key)?.trim()
    return text === undefined || text === '' ? undefined : text
  }
  const oneOf = <T extends string>(key: StudioFlywheelTurnFilterKey, labels: Readonly<Record<T, string>>): T | undefined => {
    const value = params.get(key)
    return value !== null && isLabelled(labels, value) ? value : undefined
  }
  const flagged = (key: StudioFlywheelTurnFilterKey): boolean => params.get(key) === '1'
  const capabilityId = textOf('capabilityId')
  const priorCapabilityId = textOf('priorCapabilityId')
  const demandCapabilityId = textOf('demandCapabilityId')
  const quality = oneOf('quality', STUDIO_FLYWHEEL_QUALITY_LABELS)
  const stage = oneOf('stage', STAGE_LABELS)
  const outcome = oneOf('outcome', OUTCOME_LABELS)
  const position = oneOf('position', POSITION_LABELS)
  const anomaly = oneOf('anomaly', STUDIO_INSIGHT_ANOMALY_LABELS)
  const notAnomaly = oneOf('notAnomaly', STUDIO_INSIGHT_ANOMALY_LABELS)
  const verification = oneOf('verification', VERIFICATION_LABELS)
  const review = oneOf('review', REVIEW_LABELS)
  const search = textOf('search')
  return {
    ...capabilityId === undefined ? {} : { capabilityId },
    ...priorCapabilityId === undefined ? {} : { priorCapabilityId },
    ...demandCapabilityId === undefined ? {} : { demandCapabilityId },
    ...quality === undefined ? {} : { quality },
    ...stage === undefined ? {} : { stage },
    ...flagged('clarification') ? { clarification: true } : {},
    ...flagged('contextLoss') ? { contextLoss: true } : {},
    ...flagged('newDemand') ? { newDemand: true } : {},
    ...flagged('handoff') ? { handoff: true } : {},
    ...outcome === undefined ? {} : { outcome },
    ...position === undefined ? {} : { position },
    ...anomaly === undefined ? {} : { anomaly },
    ...notAnomaly === undefined ? {} : { notAnomaly },
    ...verification === undefined ? {} : { verification },
    ...review === undefined ? {} : { review },
    ...search === undefined ? {} : { search },
  }
}

/**
 * @param params - 对话明细's query.
 * @param filter - the conditions to show.
 * @returns the query with those conditions in place of the ones it had; the days and anything else it carries stay.
 */
export function studioFlywheelTurnFilterParams(params: URLSearchParams, filter: FlywheelTurnFilter): URLSearchParams {
  const next = new URLSearchParams(params)
  for (const key of FILTER_KEYS) next.delete(key)
  for (const [key, value] of Object.entries(studioFlywheelTurnFilterQuery(filter))) next.set(key, value)
  return next
}

/** Whether the conditions in force include every one of a choice's; a choice without conditions is never in force. */
function isStudioFlywheelTurnFilterChosen(current: FlywheelTurnFilter, wanted: FlywheelTurnFilter): boolean {
  const keys = Object.keys(wanted)
  const held: { [key: string]: string | true | undefined } = current
  const asked: { [key: string]: string | true | undefined } = wanted
  return keys.length > 0 && keys.every(key => held[key] === asked[key])
}

/**
 * @param current - the conditions in force.
 * @param options - a select's choices.
 * @returns the choice in force, or undefined when the select shows its own name.
 */
export function studioFlywheelTurnFilterChoice(current: FlywheelTurnFilter, options: readonly StudioFlywheelTurnFilterOption[]): StudioFlywheelTurnFilterOption | undefined {
  return options.find(option => isStudioFlywheelTurnFilterChosen(current, option.filter))
}

/**
 * @param current - the conditions in force.
 * @param keys - the conditions to take out.
 * @returns the conditions without them.
 */
export function studioFlywheelTurnFilterWithout(current: FlywheelTurnFilter, keys: readonly string[]): FlywheelTurnFilter {
  return studioFlywheelTurnFilterOf(new URLSearchParams(Object.entries(studioFlywheelTurnFilterQuery(current)).filter(([key]) => !keys.includes(key))))
}

/**
 * @param current - the conditions in force.
 * @param options - the select's choices.
 * @param picked - the choice made, or null for the select's own name.
 * @returns the conditions after the pick: every condition any choice of the select stands for is taken out first, so one select holds one choice.
 */
export function studioFlywheelTurnFilterPicked(current: FlywheelTurnFilter, options: readonly StudioFlywheelTurnFilterOption[], picked: StudioFlywheelTurnFilterOption | null): FlywheelTurnFilter {
  const cleared = studioFlywheelTurnFilterWithout(current, options.flatMap(option => Object.keys(option.filter)))
  return { ...cleared, ...picked?.filter }
}

/** The 标签 select's choices. */
export const STUDIO_FLYWHEEL_SIGNAL_OPTIONS: readonly StudioFlywheelTurnFilterOption[] = [
  { id: 'clarification', label: '澄清', filter: { clarification: true } },
  { id: 'contextLoss', label: '上下文丢失', filter: { contextLoss: true } },
  { id: 'newDemand', label: '新需求', filter: { newDemand: true } },
  { id: 'rejected', label: '未受理', filter: { outcome: 'rejected' } },
  { id: 'handoff', label: '转出', filter: { handoff: true } },
]

/** The 得分 select's choices. */
export const STUDIO_FLYWHEEL_QUALITY_OPTIONS: readonly StudioFlywheelTurnFilterOption[] = (['high', 'medium', 'low', 'unscored'] as const)
  .map(quality => ({ id: quality, label: STUDIO_FLYWHEEL_QUALITY_LABELS[quality], filter: { quality } }))

/** The 深度评审 select's choices; the page shows the select to editors and admins only. */
export const STUDIO_FLYWHEEL_REVIEW_OPTIONS: readonly StudioFlywheelTurnFilterOption[] = (['bad', 'fair', 'uncertain', 'good', 'pending', 'none'] as const)
  .map(review => ({ id: review, label: REVIEW_LABELS[review], filter: { review } }))

/**
 * @param alignment - the statistics of the page's days; null until they are read.
 * @returns the 能力 select's choices: the capabilities the statistics list.
 */
export function studioFlywheelCapabilityOptions(alignment: StudioFlywheelAlignment | null): StudioFlywheelTurnFilterOption[] {
  return (alignment?.capabilities ?? []).map(capability => ({ id: capability.capabilityId, label: capability.name, filter: { capabilityId: capability.capabilityId } }))
}

/**
 * @param alignment - the statistics of the page's days; null until they are read.
 * @param current - the conditions in force.
 * @returns the 异常 select's choices: the anomalies the days hold, and the one in force when the days hold none of it.
 */
export function studioFlywheelAnomalyOptions(alignment: StudioFlywheelAlignment | null, current: FlywheelTurnFilter): StudioFlywheelTurnFilterOption[] {
  const held: FlywheelInsightAnomaly['key'][] = (alignment?.anomalies ?? []).filter(anomaly => anomaly.count > 0).map(anomaly => anomaly.key)
  const keys = current.anomaly === undefined || held.includes(current.anomaly) ? held : [...held, current.anomaly]
  return keys.map(anomaly => ({ id: anomaly, label: STUDIO_INSIGHT_ANOMALY_LABELS[anomaly], filter: { anomaly } }))
}

/**
 * @param filter - the conditions in force.
 * @param alignment - the statistics of the page's days, for the names of capabilities and demands; null until they are read, and an id stands for its name.
 * @returns the conditions as tags: the anomaly first, then the 标签 select's, then the others in the filter's order. A choice that stands for several conditions is one tag. The search text is no tag: its box shows it.
 */
export function studioFlywheelTurnFilterTags(filter: FlywheelTurnFilter, alignment: StudioFlywheelAlignment | null): StudioFlywheelTurnFilterTag[] {
  const capabilityName = (id: string): string => alignment?.capabilities.find(capability => capability.capabilityId === id)?.name ?? id
  const demandName = (id: string): string => alignment?.newDemands.find(demand => demand.capabilityId === id)?.name ?? capabilityName(id)
  const tags: StudioFlywheelTurnFilterTag[] = []
  if (filter.anomaly !== undefined) tags.push({ keys: ['anomaly'], label: `异常：${STUDIO_INSIGHT_ANOMALY_LABELS[filter.anomaly]}` })
  for (const signal of STUDIO_FLYWHEEL_SIGNAL_OPTIONS) {
    if (isStudioFlywheelTurnFilterChosen(filter, signal.filter)) tags.push({ keys: FILTER_KEYS.filter((key): key is StudioFlywheelTurnFilterKey => Object.hasOwn(signal.filter, key)), label: `标签：${signal.label}` })
  }
  if (filter.capabilityId !== undefined) tags.push({ keys: ['capabilityId'], label: `能力：${capabilityName(filter.capabilityId)}` })
  if (filter.priorCapabilityId !== undefined) tags.push({ keys: ['priorCapabilityId'], label: `上一轮：${capabilityName(filter.priorCapabilityId)}` })
  if (filter.quality !== undefined) tags.push({ keys: ['quality'], label: `得分：${STUDIO_FLYWHEEL_QUALITY_LABELS[filter.quality]}` })
  if (filter.stage !== undefined) tags.push({ keys: ['stage'], label: `漏斗：${STAGE_LABELS[filter.stage]}` })
  if (filter.demandCapabilityId !== undefined) tags.push({ keys: ['demandCapabilityId'], label: `新需求：${demandName(filter.demandCapabilityId)}` })
  if (filter.outcome === 'run_error') tags.push({ keys: ['outcome'], label: `结果：${OUTCOME_LABELS[filter.outcome]}` })
  if (filter.position !== undefined) tags.push({ keys: ['position'], label: POSITION_LABELS[filter.position] })
  if (filter.notAnomaly !== undefined) tags.push({ keys: ['notAnomaly'], label: `不含：${STUDIO_INSIGHT_ANOMALY_LABELS[filter.notAnomaly]}` })
  if (filter.verification !== undefined) tags.push({ keys: ['verification'], label: VERIFICATION_LABELS[filter.verification] })
  if (filter.review !== undefined) tags.push({ keys: ['review'], label: `深度评审：${REVIEW_LABELS[filter.review]}` })
  return tags
}
