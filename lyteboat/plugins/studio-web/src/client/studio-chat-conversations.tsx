/**
 * The dock's conversations, one per agent, held above the shell: moving
 * between agents, sections, and pages keeps them, and an answer keeps arriving
 * meanwhile. Each message is `POST agents/:id/chat`; stopping one closes its
 * stream, which cancels the turn. When a turn ends its session is read once
 * for the line under the answer (skill, outcome, duration) and the ontology
 * executions it left waiting, which the dock confirms or cancels with
 * `POST agents/:id/ontology/executions/:executionId/confirm|cancel`.
 * @module @lyteboat/studio-web/client/studio-chat-conversations
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { StudioChatRequest } from '@lyteboat/contracts/studio'
import { studioApi, studioErrorMessage } from './studio-api-client.ts'
import { STUDIO_EXECUTION_STILL_PENDING, type StudioExecutionDecisionRequest } from './studio-chat-execution-decisions.ts'
import {
  STUDIO_CHAT_ANSWER_START,
  foldStudioChatFrame,
  splitStudioChatStream,
  studioChatExchangesOf,
  studioChatTurnFacts,
  type StudioChatAnswer,
  type StudioChatContextChoice,
  type StudioChatExchange,
} from './studio-chat-messages.ts'

/** The conversation with one agent. */
interface StudioChatConversation {
  exchanges: StudioChatExchange[]
  /** The session it continues; undefined until the first answer's first frame. */
  sessionId: string | undefined
  /** `opening` while an earlier session is read. */
  state: 'idle' | 'answering' | 'opening'
  /** Why an earlier session could not be opened. */
  openingError: string | null
  /** The request context its messages carry; a new conversation keeps it. */
  contextChoice: StudioChatContextChoice
  typedContext: string
  /** The waiting ontology executions confirmed or cancelled here; they get no confirmation bar again. */
  decidedExecutionIds: string[]
}

/** What became of a decision: `done` when the call went through, `skip` when it was not sent. */
export type StudioExecutionDecisionOutcome = 'done' | 'skip'

/** A change of the picked request context. */
type StudioChatContextChange = Partial<Pick<StudioChatConversation, 'contextChoice' | 'typedContext'>>

interface StudioChatConversationsValue {
  conversations: Readonly<Record<string, StudioChatConversation>>
  send(agentId: string, message: string, context: StudioChatRequest['context']): void
  stop(agentId: string): void
  reset(agentId: string): void
  openSession(agentId: string, sessionId: string): void
  changeContext(agentId: string, change: StudioChatContextChange): void
  decide(agentId: string, request: StudioExecutionDecisionRequest): Promise<StudioExecutionDecisionOutcome>
}

const STUDIO_CHAT_CONVERSATION_START: StudioChatConversation = {
  exchanges: [], sessionId: undefined, state: 'idle', openingError: null, contextChoice: undefined, typedContext: '', decidedExecutionIds: [],
}

/** The waits before each read of a finished turn's facts; the session index reuses its listing for 2 s. */
const STUDIO_CHAT_FACTS_RETRY_MS = [0, 800, 1600, 2400]

const StudioChatConversationsContext = createContext<StudioChatConversationsValue | null>(null)

/** Send one message and fold its stream; `show` gets the answer after every chunk. Never throws: what broke is in the answer. */
async function streamStudioChatAnswer(agentId: string, request: StudioChatRequest, signal: AbortSignal, show: (answer: StudioChatAnswer) => void): Promise<StudioChatAnswer> {
  let answer = STUDIO_CHAT_ANSWER_START
  try {
    const reader = (await studioApi.chat(agentId, request, signal)).getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      const split = splitStudioChatStream(buffer + decoder.decode(value, { stream: true }))
      buffer = split.rest
      answer = split.frames.reduce(foldStudioChatFrame, answer)
      show(answer)
    }
    return answer.state === 'running' ? { ...answer, state: 'failed', error: '连接中断，可重新发送。' } : answer
  } catch (error: unknown) {
    return signal.aborted ? { ...answer, state: 'stopped', outcome: 'aborted' } : { ...answer, state: 'failed', error: `请求失败：${studioErrorMessage(error)}` }
  }
}

/** Mounted by the shell per user (`key`), so one user's conversations never reach another. */
export function StudioChatConversationsProvider({ children }: { children: ReactNode }) {
  const [conversations, setConversations] = useState<Record<string, StudioChatConversation>>({})
  const latest = useRef(conversations)
  /** The agents busy with an answer or an opening, and what cancels it. */
  const busy = useRef(new Map<string, AbortController>())
  /** The agents with a decision on its way. */
  const deciding = useRef(new Set<string>())
  const mounted = useRef(true)
  const exchangeCount = useRef(0)

  useEffect(() => { latest.current = conversations }, [conversations])
  useEffect(() => {
    const running = busy.current
    mounted.current = true
    return () => {
      mounted.current = false
      running.forEach(controller => controller.abort())
    }
  }, [])

  const update = useCallback((agentId: string, change: (current: StudioChatConversation) => Partial<StudioChatConversation>) => {
    setConversations((all) => {
      const current = all[agentId] ?? STUDIO_CHAT_CONVERSATION_START
      return { ...all, [agentId]: { ...current, ...change(current) } }
    })
  }, [])

  const updateExchange = useCallback((agentId: string, id: string, change: Partial<StudioChatExchange>) => {
    update(agentId, current => ({ exchanges: current.exchanges.map(exchange => exchange.id === id ? { ...exchange, ...change } : exchange) }))
  }, [update])

  const readFacts = useCallback(async (agentId: string, id: string, { sessionId, turn }: StudioChatAnswer) => {
    if (sessionId === undefined || turn === undefined) return
    // The session index reuses its listing for a moment, so a read right after the turn can miss it or its end.
    for (const delayMs of STUDIO_CHAT_FACTS_RETRY_MS) {
      await new Promise(resolve => setTimeout(resolve, delayMs))
      if (!mounted.current) return
      // A session not listed yet answers not_found; the next read finds it.
      const detail = await studioApi.sessionDetail(agentId, sessionId).catch(() => null)
      if (detail === null) continue
      const facts = studioChatTurnFacts(detail.items, turn)
      updateExchange(agentId, id, { facts })
      if (facts.outcome !== undefined) return
    }
  }, [updateExchange])

  const send = useCallback(async (agentId: string, message: string, context: StudioChatRequest['context']) => {
    if (busy.current.has(agentId)) return
    const controller = new AbortController()
    busy.current.set(agentId, controller)
    exchangeCount.current += 1
    const id = `sent:${String(exchangeCount.current)}`
    const sessionId = latest.current[agentId]?.sessionId
    const show = (answer: StudioChatAnswer): void => {
      update(agentId, current => ({
        sessionId: current.sessionId ?? answer.sessionId,
        exchanges: current.exchanges.map(exchange => exchange.id === id ? { ...exchange, answer } : exchange),
      }))
    }
    update(agentId, current => ({ state: 'answering', openingError: null, exchanges: [...current.exchanges, { id, question: message, answer: STUDIO_CHAT_ANSWER_START }] }))
    const request: StudioChatRequest = { message, ...sessionId === undefined ? {} : { sessionId }, ...context === undefined ? {} : { context } }
    const answer = await streamStudioChatAnswer(agentId, request, controller.signal, show)
    busy.current.delete(agentId)
    show(answer)
    update(agentId, () => ({ state: 'idle' }))
    await readFacts(agentId, id, answer)
  }, [update, readFacts])

  const openSession = useCallback(async (agentId: string, sessionId: string) => {
    if (busy.current.has(agentId)) return
    busy.current.set(agentId, new AbortController())
    update(agentId, () => ({ state: 'opening', openingError: null }))
    try {
      const { items } = await studioApi.sessionDetail(agentId, sessionId)
      update(agentId, () => ({ sessionId, exchanges: studioChatExchangesOf(sessionId, items), decidedExecutionIds: [] }))
    } catch (error: unknown) {
      update(agentId, () => ({ openingError: `会话打不开：${studioErrorMessage(error)}` }))
    } finally {
      busy.current.delete(agentId)
      update(agentId, () => ({ state: 'idle' }))
    }
  }, [update])

  const decide = useCallback(async (agentId: string, { executionId, decision, agentId: owner }: StudioExecutionDecisionRequest): Promise<StudioExecutionDecisionOutcome> => {
    const decided = latest.current[agentId]?.decidedExecutionIds ?? []
    if (decided.includes(executionId) || deciding.current.has(agentId) || busy.current.has(agentId)) return 'skip'
    deciding.current.add(agentId)
    try {
      const result = await studioApi.decideOntologyExecution(owner ?? agentId, executionId, decision)
      // An accepted call is not a decision: when the recheck could not read its data, the execution still waits.
      if (result.needs_confirmation) throw new Error(result.reason === '' ? STUDIO_EXECUTION_STILL_PENDING : result.reason)
      update(agentId, current => ({ decidedExecutionIds: [...current.decidedExecutionIds, executionId] }))
      return 'done'
    } finally {
      deciding.current.delete(agentId)
    }
  }, [update])

  const value = useMemo((): StudioChatConversationsValue => ({
    conversations,
    send: (agentId, message, context) => void send(agentId, message, context),
    stop: agentId => busy.current.get(agentId)?.abort(),
    reset: agentId => update(agentId, () => ({ exchanges: [], sessionId: undefined, openingError: null, decidedExecutionIds: [] })),
    openSession: (agentId, sessionId) => void openSession(agentId, sessionId),
    changeContext: (agentId, change) => update(agentId, () => change),
    decide,
  }), [conversations, send, openSession, update, decide])

  return <StudioChatConversationsContext.Provider value={value}>{children}</StudioChatConversationsContext.Provider>
}

/** The conversation with one agent, and what the dock does to it. */
export function useStudioChatConversation(agentId: string) {
  const value = useContext(StudioChatConversationsContext)
  if (value === null) throw new Error('useStudioChatConversation must be used inside StudioChatConversationsProvider')
  return {
    conversation: value.conversations[agentId] ?? STUDIO_CHAT_CONVERSATION_START,
    /** Ignored while an answer arrives. */
    send: (message: string, context: StudioChatRequest['context']) => value.send(agentId, message, context),
    stop: () => value.stop(agentId),
    reset: () => value.reset(agentId),
    openSession: (sessionId: string) => value.openSession(agentId, sessionId),
    changeContext: (change: StudioChatContextChange) => value.changeContext(agentId, change),
    /** Confirm or cancel a waiting ontology execution; `skip` when it was decided here already or the agent is busy; throws when it did not go through. */
    decide: (request: StudioExecutionDecisionRequest) => value.decide(agentId, request),
  }
}
