/**
 * The dock's messages. An answer is its thinking card (open while the answer
 * arrives, one line once it ended), then its text and business cards in the
 * order they streamed, then a line with the turn's skill, outcome, duration,
 * and the way to its session. An answer that failed shows why in place of its
 * text, or after it when an earlier session does not say why; its cards stay.
 * The last answer, once it ended, also shows a confirmation bar per ontology
 * execution its turn left waiting, unless one of its cards offers the decision.
 * @module @lyteboat/studio-web/client/studio-chat-message-list
 */

import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { LyteboatTurnOutcomeKind } from '@lyteboat/contracts'
import { StudioA2uiCard } from './studio-a2ui-card.tsx'
import type { StudioAgentCardComponents } from './studio-agent-card-components.ts'
import type { StudioExecutionDecisionOutcome } from './studio-chat-conversations.tsx'
import { STUDIO_EXECUTION_FOLLOW_UP_MESSAGES, studioCardOffersDecision, type StudioExecutionDecision, type StudioExecutionDecisionRequest } from './studio-chat-execution-decisions.ts'
import type { StudioChatAnswer, StudioChatExchange, StudioChatStep, StudioChatTurnFacts } from './studio-chat-messages.ts'
import { CheckIcon, ChevronRightIcon } from './studio-icons.tsx'
import { StudioMarkdown } from './studio-markdown.tsx'
import { formatStudioSessionSeconds } from './studio-session-format.ts'
import { toggledStudioSet } from './studio-toggled-set.ts'

const STUDIO_CHAT_OUTCOMES: Readonly<Record<LyteboatTurnOutcomeKind, string>> = {
  completed: '完成',
  tool_stopped: '工具结束',
  rejected: '准入拦截',
  aborted: '已取消',
  errored: '出错',
  stopped_by_limit: '超出上限',
}

/** The thinking card; opening or closing it by hand lasts until the answer ends. */
function StudioChatThinking({ steps, streaming }: { steps: readonly StudioChatStep[]; streaming: boolean }) {
  const [openOverride, setOpenOverride] = useState<{ open: boolean; streaming: boolean } | null>(null)
  const [openedSteps, setOpenedSteps] = useState<ReadonlySet<number>>(() => new Set())
  const open = openOverride?.streaming === streaming ? openOverride.open : streaming

  return (
    <div className={`dock-thinking ${open ? 'dock-thinking-open' : ''}`}>
      <button aria-expanded={open} className="dock-thinking-header" onClick={() => setOpenOverride({ open: !open, streaming })} type="button">
        {streaming ? <span className="dock-thinking-spinner" /> : <CheckIcon className="dock-thinking-done" />}
        <span className="dock-thinking-status">{streaming ? '思考中' : '思考完成'}</span>
        <ChevronRightIcon className="dock-thinking-chevron" />
      </button>
      {open && (
        <ol className="dock-thinking-steps">
          {steps.map((step, index) => {
            const active = streaming && index === steps.length - 1
            const expanded = active || openedSteps.has(index)
            const label = (
              <>
                <span className="dock-thinking-dot" />
                <span className="dock-thinking-label">{step.label === '' ? '思考' : step.label}</span>
              </>
            )
            return (
              <li className={`dock-thinking-step ${active ? 'dock-thinking-step-active' : ''}`} key={index}>
                {step.detail !== '' && !active
                  ? (
                    <button aria-expanded={expanded} className="dock-thinking-step-head" onClick={() => setOpenedSteps(current => toggledStudioSet(current, index))} type="button">
                      {label}
                      <ChevronRightIcon className="dock-thinking-chevron" />
                    </button>
                  )
                  : <div className="dock-thinking-step-head">{label}</div>}
                {step.detail !== '' && expanded && <div className="dock-thinking-detail">{step.detail}</div>}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

function StudioChatFacts({ agentId, answer, facts }: { agentId: string; answer: StudioChatAnswer; facts: StudioChatTurnFacts | undefined }) {
  const { sessionId, turn } = answer
  const outcome = facts?.outcome ?? answer.outcome
  const said = [
    ...facts === undefined ? [] : [facts.skill ?? '没用技能'],
    ...outcome === undefined ? [] : [STUDIO_CHAT_OUTCOMES[outcome]],
    ...facts?.durationMs === undefined ? [] : [formatStudioSessionSeconds(facts.durationMs)],
  ]
  if (said.length === 0 && sessionId === undefined) return null
  return (
    <div className="studio-dock-turn-facts" title={facts?.model === undefined ? undefined : `模型 ${facts.model}`}>
      <span>{said.join(' · ')}</span>
      {sessionId !== undefined && turn !== undefined && (
        <Link to={`/agents/${encodeURIComponent(agentId)}/sessions?${new URLSearchParams({ session: sessionId, turn: String(turn) }).toString()}`}>看过程</Link>
      )}
    </div>
  )
}

function StudioChatAnswerView({ agentId, cardComponents, exchange: { answer, facts }, awaitingAnswer, decidedExecutionIds, decisionError, onDecide, onSend }: {
  agentId: string
  cardComponents: StudioAgentCardComponents
  exchange: StudioChatExchange
  /** The conversation's last answer: only it still waits for its user. */
  awaitingAnswer: boolean
  decidedExecutionIds: readonly string[]
  decisionError: string | undefined
  /** Resolves true when the decision went through; never rejects. */
  onDecide(request: StudioExecutionDecisionRequest): Promise<boolean>
  onSend(text: string): void
}) {
  const streaming = answer.state === 'running'
  const failed = answer.state === 'failed'
  const pending = awaitingAnswer && !streaming && !failed
    ? (facts?.pendingConfirmations ?? []).filter(({ executionId }) =>
        !decidedExecutionIds.includes(executionId)
        && !answer.parts.some(part => part.kind === 'card' && studioCardOffersDecision(part.payload, executionId)))
    : []
  const decideFromBar = (executionId: string, decision: StudioExecutionDecision): void => {
    void onDecide({ executionId, decision }).then((done) => { if (done) onSend(STUDIO_EXECUTION_FOLLOW_UP_MESSAGES[decision]) })
  }
  return (
    <article className={`dock-message dock-message-assistant ${failed ? 'dock-message-error' : ''}`}>
      {answer.steps.length > 0 && <StudioChatThinking steps={answer.steps} streaming={streaming} />}
      {answer.parts.map((part, index) => {
        // Counted by kind: a text that moves into the thinking steps must not remount the cards after it.
        const key = `${part.kind}:${String(answer.parts.slice(0, index).filter(({ kind }) => kind === part.kind).length)}`
        if (part.kind === 'card') return <StudioA2uiCard agentComponents={cardComponents} key={key} onDecide={onDecide} onQuery={onSend} payload={part.payload} />
        return answer.error !== undefined || part.text.trim() === '' ? null : <div className="dock-bubble dock-markdown" key={key}><StudioMarkdown text={part.text} /></div>
      })}
      {streaming && answer.parts.length === 0 && answer.steps.length === 0 && <div className="dock-bubble dock-markdown" />}
      {failed && <div className="dock-bubble dock-bubble-plain">{answer.error ?? '本次请求未完成。'}</div>}
      {pending.map(execution => (
        <div className="dock-execution-confirm" key={execution.executionId}>
          {execution.notices.map((notice, index) => <p className="dock-confirm-notice" key={index}>{notice}</p>)}
          <div className="dock-confirm">
            <button className="btn" onClick={() => decideFromBar(execution.executionId, 'cancel')} type="button">先不办</button>
            <button className="btn btn-accent" onClick={() => decideFromBar(execution.executionId, 'confirm')} type="button">确认{execution.actionLabel}</button>
          </div>
        </div>
      ))}
      {decisionError !== undefined && <p className="dock-confirm-error" role="alert">{decisionError}</p>}
      {!streaming && <StudioChatFacts agentId={agentId} answer={answer} facts={facts} />}
    </article>
  )
}

/**
 * The scrolling list; it goes to its end whenever a question or more of an answer arrives.
 * @param questions - offered while there is no message.
 * @param onSend - sends a question, or a card's.
 * @param decidedExecutionIds - the waiting ontology executions decided here already.
 * @param onDecide - confirms or cancels a waiting ontology execution; throws when it did not go through.
 */
export function StudioChatMessageList({ agentId, cardComponents, decidedExecutionIds, exchanges, questions, onDecide, onSend }: {
  agentId: string
  cardComponents: StudioAgentCardComponents
  decidedExecutionIds: readonly string[]
  exchanges: readonly StudioChatExchange[]
  questions: readonly string[]
  onDecide(request: StudioExecutionDecisionRequest): Promise<StudioExecutionDecisionOutcome>
  onSend(text: string): void
}) {
  const streamRef = useRef<HTMLDivElement>(null)
  const [decisionError, setDecisionError] = useState<{ exchangeId: string; text: string } | null>(null)
  const decide = (exchangeId: string, request: StudioExecutionDecisionRequest): Promise<boolean> => {
    setDecisionError(null)
    return onDecide(request).then(outcome => outcome === 'done', (error: unknown) => {
      setDecisionError({ exchangeId, text: error instanceof Error ? error.message : String(error) })
      return false
    })
  }
  // Not `exchanges`: a finished turn's facts come later, and must not pull a reader back down.
  const last = exchanges.at(-1)
  useEffect(() => {
    const stream = streamRef.current
    stream?.scrollTo({ top: stream.scrollHeight, behavior: 'smooth' })
  }, [last?.id, last?.answer])

  return (
    <div className="decision-dock-stream" ref={streamRef} role="log">
      {exchanges.length === 0 && questions.length > 0 && (
        <div className="studio-dock-prompts">
          <span>试试这些问题</span>
          {questions.map(question => <button key={question} onClick={() => onSend(question)} type="button">{question}</button>)}
        </div>
      )}
      {exchanges.flatMap(exchange => [
        <article className="dock-message dock-message-user" key={`${exchange.id}:question`}>
          <div className="dock-bubble dock-bubble-plain">{exchange.question}</div>
        </article>,
        <StudioChatAnswerView
          agentId={agentId}
          awaitingAnswer={exchange === last}
          cardComponents={cardComponents}
          decidedExecutionIds={decidedExecutionIds}
          decisionError={decisionError?.exchangeId === exchange.id ? decisionError.text : undefined}
          exchange={exchange}
          key={exchange.id}
          onDecide={request => decide(exchange.id, request)}
          onSend={onSend}
        />,
      ])}
    </div>
  )
}
