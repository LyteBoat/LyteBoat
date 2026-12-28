/**
 * What an opened row of a session's timeline shows, as a property table: a
 * human message (with its turn's automatic score), a model answer, a tool
 * call (with the model step that made it), a skill activation, or a side
 * model call. Every row has its number, its turn, and a way into its stored record.
 * @module @lyteboat/studio-web/client/studio-session-item-detail
 */

import { useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { JsonValue } from '@lyteboat/contracts'
import type { StudioTimelineItem } from '@lyteboat/contracts/studio'
import type { StudioFlywheelTurnScore } from '@lyteboat/contracts/studio-flywheel'
import { StudioCopyButton } from './studio-code-body.tsx'
import { StudioFlywheelScoreLines } from './studio-flywheel-score-badge.tsx'
import { ExternalLinkIcon } from './studio-icons.tsx'
import { StudioJsonTree } from './studio-json-tree.tsx'
import {
  StudioSessionBlockToggle,
  StudioSessionDetailAction,
  StudioSessionDetailBlock,
  StudioSessionDetailLine,
  StudioSessionDetailTable,
  StudioSessionLongText,
  type StudioSessionDetailFact,
} from './studio-session-detail-table.tsx'
import { formatStudioSessionSeconds } from './studio-session-format.ts'
import { studioSessionRowNumber, studioSessionTimestampText, type StudioSessionRow, type StudioSessionStepItem } from './studio-session-rows.ts'

type StudioSessionUserItem = Extract<StudioTimelineItem, { kind: 'user' }>
type StudioSessionToolItem = Extract<StudioTimelineItem, { kind: 'tool' }>
type StudioSessionAuxItem = Extract<StudioTimelineItem, { kind: 'aux' }>

/** What every kind of row shows around its own content. */
interface StudioSessionDetailFrame {
  /** The row's number and turn, first. */
  lead: StudioSessionDetailFact[]
  /** The time, which only a narrow detail shows here, last. */
  time: StudioSessionDetailFact
  /** The way into the stored record. */
  raw: ReactNode
}

/**
 * Where a trace opens.
 * @param template - the configured link, with `{trace_id}` where the id goes; undefined when none is.
 * @param traceId - the request's trace id.
 * @returns the link; null without a template.
 */
function studioSessionTraceUrl(template: string | undefined, traceId: string): string | null {
  // The id is the caller's: encoded, it stays inside the slot the template gave it.
  return template === undefined ? null : template.replaceAll('{trace_id}', encodeURIComponent(traceId))
}

function studioSessionTraceFacts(traceId: string | undefined, template: string | undefined): StudioSessionDetailFact[] {
  if (traceId === undefined) return []
  const url = studioSessionTraceUrl(template, traceId)
  return [{
    label: 'trace',
    mono: true,
    title: traceId,
    value: (
      <>
        #{traceId.slice(0, 8)}
        {url !== null && (
          <a aria-label="在追踪系统打开" className="sd-ext" href={url} rel="noreferrer" target="_blank" title="在追踪系统打开">
            <ExternalLinkIcon />
          </a>
        )}
      </>
    ),
  }]
}

function StudioSessionUserDetail({ item, frame, score, review, traceTemplate }: {
  item: StudioSessionUserItem
  frame: StudioSessionDetailFrame
  score: StudioFlywheelTurnScore | undefined
  review: ReactNode
  traceTemplate: string | undefined
}) {
  const { agent, intake } = item.request ?? {}
  const facts: StudioSessionDetailFact[] = [
    ...frame.lead,
    ...item.imported ? [{ label: '来源', value: '外部历史' }] : [],
    ...studioSessionTraceFacts(item.request?.traceId, traceTemplate),
    ...agent?.version === undefined ? [] : [{ label: '智能体版本', value: agent.version, mono: true, title: agent.digest }],
    frame.time,
  ]
  return (
    <StudioSessionDetailTable facts={facts}>
      {intake !== undefined && (
        <StudioSessionDetailLine label="准入" lyteboatOnly>
          <span className="sdt-wrap">{intake.decision === 'pass' ? '放行' : '代答'}，由 {intake.by} 判定{intake.verdict !== undefined && `：${intake.verdict}`}</span>
        </StudioSessionDetailLine>
      )}
      {item.text !== '' && (
        <StudioSessionDetailBlock label="原文">
          <StudioSessionLongText>{item.text}</StudioSessionLongText>
        </StudioSessionDetailBlock>
      )}
      {item.request?.context !== undefined && (
        <StudioSessionDetailBlock label="请求上下文">
          <StudioSessionLongText mono><StudioJsonTree value={item.request.context} /></StudioSessionLongText>
        </StudioSessionDetailBlock>
      )}
      {score !== undefined && <StudioFlywheelScoreLines score={score} />}
      {review}
      {frame.raw}
    </StudioSessionDetailTable>
  )
}

/** The model a step used, its tokens, and its time to the first streamed piece. */
function studioSessionModelFacts({ model, usage, firstTokenMs }: StudioSessionStepItem): StudioSessionDetailFact[] {
  const tokens = (label: string, count: number | undefined): StudioSessionDetailFact[] =>
    count === undefined ? [] : [{ label, value: `${count.toLocaleString('en-US')} token`, mono: true }]
  return [
    ...model === undefined ? [] : [{ label: '模型', value: model, mono: true, title: model }],
    ...tokens('输入', usage?.inputTokens),
    ...tokens('输出', usage?.outputTokens),
    ...tokens('缓存命中', usage?.cacheReadTokens),
    ...firstTokenMs === undefined ? [] : [{ label: '首字', value: formatStudioSessionSeconds(firstTokenMs), mono: true, title: '从这一步开始到模型吐出第一段内容' }],
  ]
}

function studioSessionModelTimeFacts({ llmMs }: StudioSessionStepItem): StudioSessionDetailFact[] {
  return llmMs === undefined ? [] : [{ label: '模型用时', value: formatStudioSessionSeconds(llmMs), mono: true, title: '模型调用耗时' }]
}

function StudioSessionThinking({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  if (!open) {
    return (
      <StudioSessionDetailLine label="思考过程">
        <StudioSessionDetailAction count={`${String(text.length)} 字`} onClick={() => setOpen(true)}>展开</StudioSessionDetailAction>
      </StudioSessionDetailLine>
    )
  }
  return (
    <StudioSessionDetailBlock action={<StudioSessionBlockToggle onClick={() => setOpen(false)}>收起</StudioSessionBlockToggle>} label="思考过程">
      <StudioSessionLongText tone="muted">{text}</StudioSessionLongText>
    </StudioSessionDetailBlock>
  )
}

function StudioSessionReply({ text }: { text: string }) {
  const [showSource, setShowSource] = useState(false)
  return (
    <StudioSessionDetailBlock action={<StudioSessionBlockToggle onClick={() => setShowSource(current => !current)}>{showSource ? '看排版' : '看原文'}</StudioSessionBlockToggle>} label="回复">
      {showSource
        ? <StudioSessionLongText mono>{text}</StudioSessionLongText>
        : <StudioSessionLongText><div className="sdt-md"><ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown></div></StudioSessionLongText>}
    </StudioSessionDetailBlock>
  )
}

function StudioSessionAssistantDetail({ item, frame }: { item: StudioSessionStepItem; frame: StudioSessionDetailFrame }) {
  const facts: StudioSessionDetailFact[] = [
    ...frame.lead,
    ...studioSessionModelTimeFacts(item),
    ...item.imported ? [{ label: '来源', value: '外部历史' }] : [],
    ...studioSessionModelFacts(item),
    frame.time,
  ]
  return (
    <StudioSessionDetailTable facts={facts}>
      {item.text !== '' && <StudioSessionReply text={item.text} />}
      {item.reasoning !== undefined && <StudioSessionThinking text={item.reasoning} />}
      {frame.raw}
    </StudioSessionDetailTable>
  )
}

/** A result as a tree when it is a JSON object or array; null when it is plain text. */
function studioSessionResultTree(result: string): JsonValue | null {
  const trimmed = result.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null
  try {
    return JSON.parse(trimmed) as JsonValue
  } catch {
    // Text that only looks like JSON: it is shown as written.
    return null
  }
}

function StudioSessionToolResult({ result, isError }: { result: string; isError: boolean }) {
  const [showSource, setShowSource] = useState(false)
  const tree = isError ? null : studioSessionResultTree(result)
  return (
    <StudioSessionDetailBlock action={tree !== null && <StudioSessionBlockToggle onClick={() => setShowSource(current => !current)}>{showSource ? '看树状' : '看原文'}</StudioSessionBlockToggle>} label="结果">
      {tree !== null && !showSource
        ? <StudioSessionLongText mono><StudioJsonTree value={tree} /></StudioSessionLongText>
        : <StudioSessionLongText mono tone={isError ? 'err' : undefined}>{result}</StudioSessionLongText>}
    </StudioSessionDetailBlock>
  )
}

function StudioSessionToolDetail({ item, step, frame }: { item: StudioSessionToolItem; step: StudioSessionStepItem | undefined; frame: StudioSessionDetailFrame }) {
  const facts: StudioSessionDetailFact[] = [
    ...frame.lead,
    ...item.durationMs === undefined ? [] : [{ label: '用时', value: formatStudioSessionSeconds(item.durationMs), mono: true, title: '工具执行耗时' }],
    ...item.callId === '' ? [] : [{ label: '调用 ID', mono: true, title: item.callId, value: <>#{item.callId.slice(0, 8)}<StudioCopyButton title="调用 ID" value={item.callId} /></> }],
    ...step === undefined ? [] : [...studioSessionModelTimeFacts(step), ...studioSessionModelFacts(step)],
    frame.time,
  ]
  return (
    <StudioSessionDetailTable facts={facts}>
      <StudioSessionDetailBlock label="参数">
        <StudioSessionLongText mono>{typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments, null, 2)}</StudioSessionLongText>
      </StudioSessionDetailBlock>
      {item.result === undefined
        ? <StudioSessionDetailLine label="结果"><span className="sd-muted">没有返回：还在执行，或这一轮先结束了</span></StudioSessionDetailLine>
        : <StudioSessionToolResult isError={item.isError} result={item.result} />}
      {item.pruned && <StudioSessionDetailLine label="返回已被裁短" lyteboatOnly>后面的模型调用只看到裁短后的返回，这里是原来的</StudioSessionDetailLine>}
      {item.cards.length > 0 && <StudioSessionDetailLine label="卡片区域" lyteboatOnly><span className="sdt-wrap mono">{item.cards.join('、')}</span></StudioSessionDetailLine>}
      {item.stateDelta !== undefined && (
        <StudioSessionDetailBlock label="状态变化" lyteboatOnly>
          <StudioSessionLongText mono>{JSON.stringify(item.stateDelta, null, 2)}</StudioSessionLongText>
        </StudioSessionDetailBlock>
      )}
      {step !== undefined && step.text !== '' && <StudioSessionDetailLine label="调用前说明"><span className="sdt-wrap">{step.text}</span></StudioSessionDetailLine>}
      {step?.reasoning !== undefined && <StudioSessionThinking text={step.reasoning} />}
      {frame.raw}
    </StudioSessionDetailTable>
  )
}

function StudioSessionAuxDetail({ item, frame }: { item: StudioSessionAuxItem; frame: StudioSessionDetailFrame }) {
  const facts: StudioSessionDetailFact[] = [
    ...frame.lead,
    { label: '用途', value: item.purpose, mono: true, title: item.purpose },
    { label: '用时', value: formatStudioSessionSeconds(item.durationMs), mono: true, title: '模型调用耗时' },
    frame.time,
  ]
  return (
    <StudioSessionDetailTable facts={facts}>
      {item.failure !== undefined && <StudioSessionDetailLine label="失败"><span className="sdt-wrap sd-err">{item.failure}</span></StudioSessionDetailLine>}
      {frame.raw}
    </StudioSessionDetailTable>
  )
}

/**
 * The detail of an opened row; a marker has none.
 * @param index - the row's place in the timeline.
 * @param score - the automatic score the row carries, shown in full under the turn's question.
 * @param review - the lines of the turn's deep review, under the score of the turn's question.
 * @param traceTemplate - the configured trace link, when there is one.
 * @param onOpenRecord - opens the row's stored record.
 */
export function StudioSessionRowDetail({ row: { item, step }, index, score, review, traceTemplate, onOpenRecord }: {
  row: StudioSessionRow
  index: number
  score: StudioFlywheelTurnScore | undefined
  review?: ReactNode
  traceTemplate: string | undefined
  onOpenRecord(): void
}) {
  const frame: StudioSessionDetailFrame = {
    lead: [{ label: '序号', value: studioSessionRowNumber(index), mono: true }, { label: '轮次', value: `第 ${String(item.turn)} 轮` }],
    time: { label: '时间', value: studioSessionTimestampText(item.time), mono: true, narrowOnly: true },
    raw: <StudioSessionDetailLine label="原始记录"><StudioSessionDetailAction count="JSON" onClick={onOpenRecord}>打开</StudioSessionDetailAction></StudioSessionDetailLine>,
  }
  switch (item.kind) {
    case 'user': return <StudioSessionUserDetail frame={frame} item={item} review={review} score={score} traceTemplate={traceTemplate} />
    case 'assistant': return <StudioSessionAssistantDetail frame={frame} item={item} />
    case 'tool': return <StudioSessionToolDetail frame={frame} item={item} step={step} />
    case 'skill': return <StudioSessionDetailTable facts={[...frame.lead, { label: '技能', value: item.skill, mono: true, title: item.skill }, frame.time]}>{frame.raw}</StudioSessionDetailTable>
    case 'aux': return <StudioSessionAuxDetail frame={frame} item={item} />
    case 'compaction':
    case 'turn-end': return null
  }
}
