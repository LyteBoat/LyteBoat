/**
 * How one turn is laid out for a model: the turn's items with their `seq`, so
 * a score can cite them, the facts the log holds stated as facts (how the
 * turn ended, what the admission decided, which skill was active, which tool
 * calls failed), and the earlier exchanges. Each part is cut to its limit; a
 * turn over its own limits keeps its first question and its latest items and
 * leaves the middle out; every cut is recorded.
 * @module @lyteboat/flywheel-judge/turn-layout
 */

import type { JsonValue } from '@lyteboat/contracts'
import type { FlywheelTurnExchange, FlywheelTurnItem, FlywheelTurnJudging, FlywheelTurnMaterial } from '@lyteboat/contracts/flywheel'
import type { FlywheelJudgeConfig } from './flywheel-judge-config.ts'
import { FLYWHEEL_JUDGE_CUT_MARK, FLYWHEEL_JUDGE_OUTCOME_LABELS } from './judge-prompt.ts'

/** The limits a layout cuts to. */
type FlywheelTurnLayoutLimits = Pick<
  FlywheelJudgeConfig,
  'questionMaxChars' | 'answerMaxChars' | 'priorMaxChars' | 'toolItemMaxChars' | 'toolTraceMaxChars' | 'cardTextMaxChars' | 'verificationToolResultMaxChars' | 'maxTurnItems' | 'maxTurnChars'
>

type FlywheelJudgeCut = FlywheelTurnJudging['cuts'][number]

type FlywheelToolItem = Extract<FlywheelTurnItem, { kind: 'tool' }>

/** The text an item's size is counted by: an item as the log holds it and as a model reads it both have it. */
type FlywheelSizedItem =
  | { kind: 'user' | 'assistant' | 'card'; text: string }
  | { kind: 'skill'; skill: string }
  | { kind: 'tool'; arguments: JsonValue; result?: string }

/** One item of a turn as a model reads it. */
type FlywheelLaidOutItem =
  | { seq: number; kind: 'user'; text: string }
  | { seq: number; kind: 'assistant'; text: string; by_admission?: true }
  | { seq: number; kind: 'skill'; skill: string }
  | { seq: number; kind: 'tool'; call_id: string; name: string; arguments: JsonValue; status: 'succeeded' | 'failed' | 'no_result'; error_code?: string; result?: string }
  | { seq: number; kind: 'card'; call_id: string; area: string; text: string }

/** A turn laid out for the scoring call. */
export type FlywheelTurnLayout = {
  /** The user message's JSON. */
  payload: {
    prior: FlywheelTurnExchange[]
    turn: {
      outcome: string
      rejected_by_admission: boolean
      admission?: { by: string; decision: 'pass' | 'reply'; verdict?: string }
      active_skill: string | null
      failed_tool_calls: string[]
      /** How many items were left out between the first question and the latest items. */
      omitted_items: number
      items: FlywheelLaidOutItem[]
    }
  }
  cuts: FlywheelJudgeCut[]
}

/** The requested tool results laid out for the verification call. */
type FlywheelVerificationLayout = {
  payload: {
    items: FlywheelLaidOutItem[]
    verify: { capabilities: string[]; requests: { call_id: string; need: string }[] }
  }
  cuts: FlywheelJudgeCut[]
}

function cutText(text: string, maxChars: number, part: string, cuts: FlywheelJudgeCut[]): string {
  if (text.length <= maxChars) return text
  cuts.push({ part, hadChars: text.length, keptChars: maxChars })
  return text.slice(0, maxChars) + FLYWHEEL_JUDGE_CUT_MARK
}

function argumentsText(toolItem: { arguments: JsonValue }): string {
  return typeof toolItem.arguments === 'string' ? toolItem.arguments : JSON.stringify(toolItem.arguments)
}

function itemChars(item: FlywheelSizedItem): number {
  switch (item.kind) {
    case 'user':
    case 'assistant':
    case 'card': return item.text.length
    case 'skill': return item.skill.length
    case 'tool': return argumentsText(item).length + (item.result?.length ?? 0)
  }
}

function layOutTool(toolItem: FlywheelToolItem, limits: { argumentsMaxChars: number; resultMaxChars: number }, partPrefix: string, cuts: FlywheelJudgeCut[]): FlywheelLaidOutItem {
  const serialized = argumentsText(toolItem)
  return {
    seq: toolItem.seq,
    kind: 'tool',
    call_id: toolItem.callId,
    name: toolItem.name,
    arguments: serialized.length <= limits.argumentsMaxChars ? toolItem.arguments : cutText(serialized, limits.argumentsMaxChars, `${partPrefix}item:${toolItem.seq}:arguments`, cuts),
    status: toolItem.isError ? 'failed' : toolItem.result === undefined ? 'no_result' : 'succeeded',
    ...toolItem.errorCode === undefined ? {} : { error_code: toolItem.errorCode },
    ...toolItem.result === undefined ? {} : { result: cutText(toolItem.result, limits.resultMaxChars, `${partPrefix}item:${toolItem.seq}:result`, cuts) },
  }
}

/** The limit of each tool part: the per-item limit, or an even share of the trace's when the parts together pass it. */
function toolPartMaxChars(items: readonly FlywheelTurnItem[], limits: FlywheelTurnLayoutLimits): number {
  const lengths = items.flatMap(item => item.kind === 'tool' ? [argumentsText(item).length, ...item.result === undefined ? [] : [item.result.length]] : [])
  const cappedChars = lengths.reduce((sum, length) => sum + Math.min(length, limits.toolItemMaxChars), 0)
  return cappedChars <= limits.toolTraceMaxChars ? limits.toolItemMaxChars : Math.floor(limits.toolTraceMaxChars / lengths.length)
}

function layOutPrior(prior: readonly FlywheelTurnExchange[], maxChars: number, cuts: FlywheelJudgeCut[]): FlywheelTurnExchange[] {
  if (prior.length === 0) return []
  const shareChars = Math.floor(maxChars / prior.length)
  return prior.map((exchange) => {
    const question = cutText(exchange.question, Math.floor(shareChars / 3), `prior:${exchange.turn}:question`, cuts)
    const answerMaxChars = shareChars - Math.min(exchange.question.length, Math.floor(shareChars / 3))
    return { turn: exchange.turn, question, answer: cutText(exchange.answer, answerMaxChars, `prior:${exchange.turn}:answer`, cuts) }
  })
}

function layOutItem(item: FlywheelTurnItem, limits: FlywheelTurnLayoutLimits & { toolPartMaxChars: number }, cuts: FlywheelJudgeCut[]): FlywheelLaidOutItem {
  switch (item.kind) {
    case 'user': return { seq: item.seq, kind: 'user', text: cutText(item.text, limits.questionMaxChars, `item:${item.seq}:text`, cuts) }
    case 'assistant': return { seq: item.seq, kind: 'assistant', text: cutText(item.text, limits.answerMaxChars, `item:${item.seq}:text`, cuts), ...item.byAdmission ? { by_admission: true as const } : {} }
    case 'skill': return { seq: item.seq, kind: 'skill', skill: item.skill }
    case 'tool': return layOutTool(item, { argumentsMaxChars: limits.toolPartMaxChars, resultMaxChars: limits.toolPartMaxChars }, '', cuts)
    case 'card': return { seq: item.seq, kind: 'card', call_id: item.callId, area: item.area, text: cutText(item.text, limits.cardTextMaxChars, `item:${item.seq}:text`, cuts) }
  }
}

/**
 * Lay out a turn's items within the turn's two limits. A turn over either
 * keeps what a score is about, the items up to its first question and its
 * latest ones (the last always), and leaves out the stretch between them; the
 * character limit counts the items as cut to their own limits.
 * @returns the items sent, how many were left out, and the cuts: the stretch left out, by the `seq` of its first and last item, then each sent item's own.
 */
function layOutItemsWithinTurnLimits(turnItems: readonly FlywheelTurnItem[], limits: FlywheelTurnLayoutLimits): { items: FlywheelLaidOutItem[]; omittedItems: number; cuts: FlywheelJudgeCut[] } {
  const headCount = turnItems.findIndex(item => item.kind === 'user') + 1
  const latestStart = Math.max(headCount, turnItems.length - Math.max(1, limits.maxTurnItems - headCount))
  const head = turnItems.slice(0, headCount)
  const latest = turnItems.slice(latestStart)
  const itemLimits = { ...limits, toolPartMaxChars: toolPartMaxChars([...head, ...latest], limits) }
  const layOut = (item: FlywheelTurnItem): { laidOut: FlywheelLaidOutItem; itemCuts: FlywheelJudgeCut[] } => {
    const itemCuts: FlywheelJudgeCut[] = []
    return { laidOut: layOutItem(item, itemLimits, itemCuts), itemCuts }
  }
  const sentHead = head.map(layOut)
  const laidOutLatest = latest.map(layOut)
  const latestMaxChars = limits.maxTurnChars - sentHead.reduce((sum, { laidOut }) => sum + itemChars(laidOut), 0)
  let latestChars = 0
  let sentLatestCount = 0
  for (const { laidOut } of laidOutLatest.toReversed()) {
    latestChars += itemChars(laidOut)
    if (sentLatestCount > 0 && latestChars > latestMaxChars) break
    sentLatestCount += 1
  }
  const sent = [...sentHead, ...laidOutLatest.slice(laidOutLatest.length - sentLatestCount)]
  const omitted = turnItems.slice(headCount, turnItems.length - sentLatestCount)
  const firstOmitted = omitted[0]
  const lastOmitted = omitted.at(-1)
  return {
    items: sent.map(({ laidOut }) => laidOut),
    omittedItems: omitted.length,
    cuts: [
      ...firstOmitted === undefined || lastOmitted === undefined ? [] : [{ part: `items:${firstOmitted.seq}-${lastOmitted.seq}`, hadChars: omitted.reduce((sum, item) => sum + itemChars(item), 0), keptChars: 0 }],
      ...sent.flatMap(({ itemCuts }) => itemCuts),
    ],
  }
}

/**
 * Lay out a turn for the scoring call.
 * @param material - the turn, uncut.
 * @param limits - what each part, and the turn's items together, are cut to.
 * @returns the user message's JSON and the cuts made.
 */
export function layOutFlywheelTurn(material: FlywheelTurnMaterial, limits: FlywheelTurnLayoutLimits): FlywheelTurnLayout {
  const { items, omittedItems, cuts } = layOutItemsWithinTurnLimits(material.items, limits)
  return {
    payload: {
      prior: layOutPrior(material.prior, limits.priorMaxChars, cuts),
      turn: {
        outcome: FLYWHEEL_JUDGE_OUTCOME_LABELS[material.outcome],
        rejected_by_admission: material.outcome === 'rejected',
        ...material.intake === undefined ? {} : { admission: material.intake },
        active_skill: material.activeSkill ?? null,
        failed_tool_calls: material.items.flatMap(item => item.kind === 'tool' && item.isError ? [item.callId] : []),
        omitted_items: omittedItems,
        items,
      },
    },
    cuts,
  }
}

/**
 * @param material - the turn.
 * @returns the tool calls whose result a verification can read, by call id.
 */
export function flywheelVerifiableToolsOf(material: FlywheelTurnMaterial): Map<string, FlywheelToolItem> {
  return new Map(material.items.flatMap((item): [string, FlywheelToolItem][] => item.kind === 'tool' && item.result !== undefined ? [[item.callId, item]] : []))
}

/**
 * Lay out the verification call: the question, the answer, and the cards as
 * the scoring call read them, and the requested tool results at the larger
 * limit.
 * @param material - the turn, uncut.
 * @param layout - the turn as the scoring call read it.
 * @param verify - the capabilities whose groundedness waits, and the tool results asked for.
 * @param limits - what each part is cut to.
 * @returns the user message's JSON and the cuts made to the requested tool calls.
 */
export function layOutFlywheelVerification(
  material: FlywheelTurnMaterial,
  layout: FlywheelTurnLayout,
  verify: { capabilities: string[]; requests: { callId: string; need: string }[] },
  limits: FlywheelTurnLayoutLimits,
): FlywheelVerificationLayout {
  const cuts: FlywheelJudgeCut[] = []
  const verifiable = flywheelVerifiableToolsOf(material)
  const requested = verify.requests.flatMap((request) => {
    const toolItem = verifiable.get(request.callId)
    return toolItem === undefined ? [] : [layOutTool(toolItem, { argumentsMaxChars: limits.toolItemMaxChars, resultMaxChars: limits.verificationToolResultMaxChars }, 'verification:', cuts)]
  })
  const answered = layout.payload.turn.items.filter(item => item.kind === 'user' || item.kind === 'assistant' || item.kind === 'card')
  return {
    payload: {
      items: [...answered, ...requested].sort((left, right) => left.seq - right.seq),
      verify: { capabilities: verify.capabilities, requests: verify.requests.map(request => ({ call_id: request.callId, need: request.need })) },
    },
    cuts,
  }
}

/**
 * @param item - one item of a turn.
 * @param maxChars - the excerpt's limit.
 * @returns the head of the item's text, as the evidence of a score keeps it.
 */
export function flywheelItemExcerpt(item: FlywheelTurnItem, maxChars: number): string {
  switch (item.kind) {
    case 'user':
    case 'assistant':
    case 'card': return item.text.slice(0, maxChars)
    case 'skill': return item.skill.slice(0, maxChars)
    case 'tool': return `${item.name}(${argumentsText(item)})${item.result === undefined ? '' : ` → ${item.result}`}`.slice(0, maxChars)
  }
}
