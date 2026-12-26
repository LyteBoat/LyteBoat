import { expect, test } from 'vitest'
import type { OntologyExecutionResult } from '@lyteboat/contracts/ontology'
import { OntologyGraph, ontologyActorOf } from '@lyteboat/ontology'
import { TsCodeGraph } from '../src/code-graph/ts-code-graph.ts'
import { OntologyExecuteRunner } from '../src/ontology-execute-runner.ts'
import { OntologyQueryRunner } from '../src/ontology-query-runner.ts'
import { bookAlreadyLent, createLibraryDomain } from './fixtures/library-domain.ts'
import type { LibraryDomain } from './fixtures/library-domain.ts'
import { MemoryExecutionStore } from './fixtures/memory-execution-store.ts'

const BORROW = 'library.BorrowBook'
const RESERVE = 'library.ReserveBook'
const NO_RECEIPT = 'library.StampCard'
const RENEW = 'library.RenewLoans'
const DEPOSIT = 'library.DepositItem'
const RETRY_REASON = '这是接着上一次结果不明的那一笔重试，用的是同一个幂等键'
const DEPOSIT_PARAMS = { locker: { room: '二楼' } }

interface Library {
  readonly domain: LibraryDomain
  readonly store: MemoryExecutionStore
  readonly runner: OntologyExecuteRunner
  readonly errors: string[]
  /** A runner over the same domain and ledger whose graph is another version. */
  runnerOfVersion(versionId: string): OntologyExecuteRunner
  submit(actionId: string, submitted?: { subjectId?: string; scope?: string; userId?: string; params?: Record<string, unknown>; actorContext?: Record<string, string> }): Promise<OntologyExecutionResult>
  storedOf(executionId: string): { status: string; request: { params: unknown; notices: unknown; actor_context: unknown } }
}

function graphOfVersion(versionId: string): OntologyGraph {
  return new OntologyGraph({ versionId, root: '/ontology', domains: [], nodes: [], edges: [], codeGraph: new TsCodeGraph({ nodes: [], edges: [] }) })
}

function library(withStore = true): Library {
  const domain = createLibraryDomain()
  const store = new MemoryExecutionStore()
  const errors: string[] = []
  const queryRunner = new OntologyQueryRunner(domain.registry, domain.providers)
  const runnerOfVersion = (versionId: string): OntologyExecuteRunner =>
    new OntologyExecuteRunner({ graph: graphOfVersion(versionId), registry: domain.registry, queryRunner, gateways: domain.gateways }, withStore ? store : undefined, undefined, { agentId: 'a', log: { error: message => errors.push(message) } })
  const runner = runnerOfVersion('v1')
  return {
    domain,
    store,
    runner,
    errors,
    runnerOfVersion,
    submit: (actionId, submitted = {}) => runner.submit(actionId, submitted.subjectId ?? 'M-2', submitted.params ?? (actionId === NO_RECEIPT || actionId === RENEW ? {} : { book_id: 'B-1' }), {
      requestScope: submitted.scope ?? 's1:run1',
      sessionId: 's1',
      userId: submitted.userId ?? 'u1',
      ...(submitted.actorContext === undefined ? {} : { actorContext: submitted.actorContext }),
    }),
    storedOf: (executionId) => {
      const entry = store.entries.get(executionId)
      if (entry === undefined) throw new Error(`no execution ${executionId}`)
      return { status: entry.status, request: JSON.parse(entry.paramsJson) }
    },
  }
}

// ── validate ──────────────────────────────────────────────────────────

test('validate of a passing action is valid, writes no row, and calls no gateway', async () => {
  const lib = library()

  const result = await lib.runner.validate(BORROW, 'M-2', { book_id: 'B-1' })

  expect(result).toMatchObject({ status: 'valid', mode: 'validate', needs_confirmation: false, params: { book_id: 'B-1' }, notices: ['三十天内归还'] })
  expect(result.rules.map(rule => rule.status)).toEqual(['accept', 'accept'])
  expect(result.next).toBe('可以办。用 submit 提交，参数不变。notices 里的提醒要告诉用户。')
  expect(lib.domain.desk.calls).toEqual([])
  expect(lib.store.entries.size).toBe(0)
})

test('validate of an action that needs confirmation says so', async () => {
  expect(await library().runner.validate(RESERVE, 'M-2', { book_id: 'B-1' })).toMatchObject({ status: 'valid', needs_confirmation: true })
})

test('validate without a required param is missing_input naming the field', async () => {
  const result = await library().runner.validate(BORROW, 'M-2', {})

  expect(result).toMatchObject({ status: 'missing_input', reason: '还缺参数：book_id', rules: [], missing: ['book_id'] })
  expect(result.param_errors.map(paramError => paramError.name)).toEqual(['book_id'])
})

test.each([
  [{ book_id: 5 }, 'book_id', 'params 不合法：book_id 要填字符串（给的是 5）'],
  [{ book_id: 'B-1', shelf: 'A' }, 'shelf', 'params 不合法：shelf 没有这个输入，能填的有：book_id'],
])('validate with a wrong param %j is invalid naming the field', async (params, fieldName, reason) => {
  const result = await library().runner.validate(BORROW, 'M-2', params)

  expect(result).toMatchObject({ status: 'invalid', reason, rules: [], next: 'params 不合法。照 reason 改好 params 再调一次，不用问用户。' })
  expect(result.param_errors.map(paramError => paramError.name)).toEqual([fieldName])
})

test('validate with both a missing and a wrong param is invalid with both reasons', async () => {
  const result = await library().runner.validate(BORROW, 'M-2', { shelf: 'A' })

  expect(result).toMatchObject({ status: 'invalid', reason: 'params 不合法：shelf 没有这个输入，能填的有：book_id。还缺参数：book_id' })
  expect(result.param_errors.map(paramError => paramError.name)).toEqual(['shelf'])
})

test('validate of a passing action carries the params with defaults filled in', async () => {
  expect((await library().runner.validate(DEPOSIT, 'M-2', DEPOSIT_PARAMS)).params).toEqual({ locker: { room: '二楼', row: 1 }, note: '当天取' })
})

test('validate rejected by a rule gives the first rejection reason', async () => {
  expect(await library().runner.validate(BORROW, 'M-1', { book_id: 'B-1' })).toMatchObject({ status: 'rejected', reason: '有逾期', notices: [] })
})

test('validate with a fact that was not fetched is unknown and lists it as missing', async () => {
  expect(await library().runner.validate(BORROW, 'M-3', { book_id: 'B-1' })).toMatchObject({ status: 'unknown', missing: ['loans'] })
})

test.each([[NO_RECEIPT, {}], [BORROW, { book_id: 'B-1' }]])('validate of %s on a subject the provider does not have is invalid naming it', async (actionId, params) => {
  expect(await library().runner.validate(actionId, 'M-9', params)).toMatchObject({ status: 'invalid', reason: '没有这个读者：M-9', rules: [] })
})

test('validate when the provider fails to read the subject is unknown', async () => {
  const lib = library()
  lib.domain.desk.isSourceBroken = true

  expect(await lib.runner.validate(NO_RECEIPT, 'M-2', {})).toMatchObject({ status: 'unknown', reason: '提交缺少事实：member（数据源出错：TypeError）' })
})

test.each([['M-2', 'valid', ''], ['M-1', 'rejected', '只能办自己名下的借阅']])('validate passes the actor %s to a required rule', async (userId, status, reason) => {
  expect(await library().runner.validate(RENEW, 'M-2', {}, ontologyActorOf(userId))).toMatchObject({ status, reason })
})

test('validate without an actor is unknown for a rule that reads the actor', async () => {
  expect(await library().runner.validate(RENEW, 'M-2', {})).toMatchObject({ status: 'unknown', reason: '缺少事实：actor（不知道当前用户是谁）' })
})

test.each(['library.Nothing', 'library.no_overdue_loan'])('validate of %s, which is not an action, is invalid', async (actionId) => {
  expect(await library().runner.validate(actionId, 'M-2', {})).toMatchObject({ status: 'invalid', reason: `没有这个动作：${actionId}` })
})

// ── submit: an action that needs no confirmation ──────────────────────

test('submit calls the gateway once with the execution id as the key and keeps the receipt', async () => {
  const lib = library()

  const result = await lib.submit(BORROW)

  expect(result).toMatchObject({ status: 'succeeded', mode: 'submit', receipt: { ref: 'LEND-1', summary: '已借出', changes: ['在借本数加一'] } })
  expect(lib.domain.desk.calls).toEqual([['M-2', 'B-1', result.execution_id]])
  expect(await lib.runner.status(result.execution_id, 'u1')).toMatchObject({ status: 'succeeded', receipt: result.receipt })
  expect(lib.store.entries.get(result.execution_id)).toMatchObject({ agentId: 'a', userId: 'u1', sessionId: 's1', graphVersion: 'v1', actionId: BORROW, subjectId: 'M-2' })
})

test('submit again in the same request scope returns the same execution without a second call', async () => {
  const lib = library()
  const first = await lib.submit(BORROW)

  const second = await lib.submit(BORROW)

  expect(second).toMatchObject({ execution_id: first.execution_id, status: 'succeeded', receipt: first.receipt })
  expect(lib.domain.desk.calls).toHaveLength(1)
})

test('submit in another request scope is a new execution', async () => {
  const lib = library()
  const first = await lib.submit(BORROW, { scope: 's1:run1' })

  const second = await lib.submit(BORROW, { scope: 's1:run2' })

  expect(second.execution_id).not.toBe(first.execution_id)
  expect(lib.domain.desk.calls.map(call => call[2])).toEqual([first.execution_id, second.execution_id])
})

test('submit rejected by a rule writes no row and calls no gateway', async () => {
  const lib = library()

  expect(await lib.submit(BORROW, { subjectId: 'M-1' })).toMatchObject({ status: 'rejected', mode: 'submit', execution_id: '' })
  expect(lib.domain.desk.calls).toEqual([])
  expect(lib.store.entries.size).toBe(0)
})

test('submit refused by the gateway is failed and is not retried', async () => {
  const lib = library()
  lib.domain.desk.raises = bookAlreadyLent()

  const result = await lib.submit(BORROW)
  const again = await lib.submit(BORROW)

  expect(result).toMatchObject({ status: 'failed', reason: '这本书已经借出', receipt: null, next: '没办成。把 reason 告诉用户。notices 里的提醒要告诉用户。' })
  expect(again).toMatchObject({ execution_id: result.execution_id, status: 'failed' })
  expect(lib.domain.desk.calls).toHaveLength(1)
})

test('submit that throws another error is uncertain, and the report holds no params and no message', async () => {
  const lib = library()
  lib.domain.desk.raises = new RangeError('读者 M-2 的电话是 SECRET-PHONE')

  const result = await lib.submit(BORROW, { params: { book_id: 'B-SECRET' } })

  expect(result).toMatchObject({ status: 'uncertain', reason: 'RangeError' })
  expect(lib.storedOf(result.execution_id).status).toBe('uncertain')
  expect(lib.errors).toHaveLength(1)
  expect(lib.errors[0]).toContain('RangeError')
  expect(lib.errors[0]).not.toContain('SECRET')
})

test('submit whose function returns no receipt is uncertain', async () => {
  const lib = library()

  expect(await lib.submit(NO_RECEIPT)).toMatchObject({ status: 'uncertain', reason: '提交函数没有交回回执' })
  expect(lib.domain.desk.calls).toHaveLength(1)
})

test('submit for a subject the provider does not have writes no row', async () => {
  const lib = library()

  expect(await lib.submit(BORROW, { subjectId: 'M-9' })).toMatchObject({ status: 'invalid', reason: '没有这个读者：M-9', execution_id: '' })
  expect(lib.store.entries.size).toBe(0)
})

test('submit without a store is disabled and calls no gateway', async () => {
  const lib = library(false)

  expect(await lib.submit(BORROW)).toMatchObject({ status: 'disabled', reason: '这里不真办理', execution_id: '' })
  expect(lib.domain.desk.calls).toEqual([])
  expect(await lib.runner.status('e1', 'u1')).toMatchObject({ status: 'invalid', reason: '没有这笔办理' })
  expect(await lib.runner.confirm('e1', 'u1')).toMatchObject({ status: 'invalid' })
  expect(await lib.runner.cancel('e1', 'u1')).toMatchObject({ status: 'invalid', mode: 'cancel' })
})

test('submit on another user\'s subject is rejected without a row', async () => {
  const lib = library()

  expect(await lib.submit(RENEW, { userId: 'M-1' })).toMatchObject({ status: 'rejected', reason: '只能办自己名下的借阅', execution_id: '' })
  expect(lib.store.entries.size).toBe(0)
})

// ── submit after an uncertain ending ──────────────────────────────────

async function uncertainBorrow(lib: Library): Promise<OntologyExecutionResult> {
  lib.domain.desk.raises = new RangeError('超时')
  const uncertain = await lib.submit(BORROW, { scope: 's1:run1' })
  lib.domain.desk.raises = undefined
  return uncertain
}

test('submit after an uncertain ending in a new request scope retries with the same key', async () => {
  const lib = library()
  const uncertain = await uncertainBorrow(lib)

  const retried = await lib.submit(BORROW, { scope: 's1:run2' })

  expect(retried).toMatchObject({ execution_id: uncertain.execution_id, status: 'succeeded', reason: RETRY_REASON })
  expect(lib.domain.desk.calls.map(call => call[2])).toEqual([uncertain.execution_id, uncertain.execution_id])
  expect(lib.store.entries.size).toBe(1)
})

test('submit after an uncertain ending in the same request scope does not retry', async () => {
  const lib = library()
  const uncertain = await uncertainBorrow(lib)

  expect(await lib.submit(BORROW, { scope: 's1:run1' })).toMatchObject({ execution_id: uncertain.execution_id, status: 'uncertain' })
  expect(lib.domain.desk.calls).toHaveLength(1)
})

test('a retry the gateway refuses is failed with the retry note and the refusal', async () => {
  const lib = library()
  await uncertainBorrow(lib)
  lib.domain.desk.raises = bookAlreadyLent()

  expect(await lib.submit(BORROW, { scope: 's1:run2' })).toMatchObject({ status: 'failed', reason: `${RETRY_REASON}。这本书已经借出` })
})

test('a retry that loses the claim returns the row as it stands without a gateway call', async () => {
  const lib = library()
  const uncertain = await uncertainBorrow(lib)
  const realTransition = lib.store.transitionExecution.bind(lib.store)
  lib.store.transitionExecution = async (executionId, fromStatus, toStatus, transition) => {
    // Another caller claims the row first.
    if (fromStatus === 'uncertain') await realTransition(executionId, 'uncertain', 'submitting', { updatedAt: 1 })
    return realTransition(executionId, fromStatus, toStatus, transition)
  }

  expect(await lib.submit(BORROW, { scope: 's1:run2' })).toMatchObject({ execution_id: uncertain.execution_id, status: 'submitting' })
  expect(lib.domain.desk.calls).toHaveLength(1)
})

test('submit after an uncertain ending under an older graph retries the same execution under the new version', async () => {
  const lib = library()
  const uncertain = await uncertainBorrow(lib)

  const retried = await lib.runnerOfVersion('v2').submit(BORROW, 'M-2', { book_id: 'B-1' }, { requestScope: 's1:run2', sessionId: 's1', userId: 'u1' })

  expect(retried).toMatchObject({ execution_id: uncertain.execution_id, status: 'succeeded' })
  expect(lib.store.entries.get(uncertain.execution_id)?.graphVersion).toBe('v2')
})

test('submit repeated in the retry\'s scope after the retry succeeded does not submit again', async () => {
  const lib = library()
  await uncertainBorrow(lib)
  const retried = await lib.submit(BORROW, { scope: 's1:run2' })

  expect(await lib.submit(BORROW, { scope: 's1:run2' })).toMatchObject({ execution_id: retried.execution_id, status: 'succeeded' })
  expect(lib.domain.desk.calls).toHaveLength(2)
})

// ── submit: an action that needs confirmation ─────────────────────────

test('submit of an action that needs confirmation waits without a gateway call', async () => {
  const lib = library()

  const result = await lib.submit(RESERVE)

  expect(result).toMatchObject({ status: 'pending_confirmation', needs_confirmation: true, notices: ['三十天内归还'] })
  expect(result.execution_id).not.toBe('')
  expect(lib.domain.desk.calls).toEqual([])
  expect(lib.storedOf(result.execution_id).status).toBe('pending_confirmation')
})

test('submit of a waiting action again with the same params returns the same execution, whatever the scope', async () => {
  const lib = library()
  const first = await lib.submit(RESERVE, { scope: 's1:run1' })

  expect(await lib.submit(RESERVE, { scope: 's1:run2' })).toMatchObject({ execution_id: first.execution_id, status: 'pending_confirmation' })
  expect(lib.store.entries.size).toBe(1)
})

test('submit of a confirmed action after a settled one opens a new execution', async () => {
  const lib = library()
  const first = await lib.submit(RESERVE, { scope: 's1:run1' })
  await lib.runner.cancel(first.execution_id, 'u1')

  const second = await lib.submit(RESERVE, { scope: 's1:run2' })

  expect(second.execution_id).not.toBe(first.execution_id)
  expect(second.status).toBe('pending_confirmation')
})

test('submit of a confirmed action after an uncertain ending reopens the same execution for confirmation', async () => {
  const lib = library()
  const pending = await lib.submit(RESERVE)
  lib.domain.desk.raises = new RangeError('超时')
  expect((await lib.runner.confirm(pending.execution_id, 'u1')).status).toBe('uncertain')
  lib.domain.desk.raises = undefined

  const reopened = await lib.submit(RESERVE, { scope: 's1:run2' })
  const confirmed = await lib.runner.confirm(pending.execution_id, 'u1')

  expect(reopened).toMatchObject({ execution_id: pending.execution_id, status: 'pending_confirmation', reason: RETRY_REASON })
  expect(confirmed.status).toBe('succeeded')
  expect(lib.domain.desk.calls.map(call => call[2])).toEqual([pending.execution_id, pending.execution_id])
})

// ── confirm ───────────────────────────────────────────────────────────

test('confirm submits once with the execution id as the key', async () => {
  const lib = library()
  const pending = await lib.submit(RESERVE)

  const confirmed = await lib.runner.confirm(pending.execution_id, 'u1')

  expect(confirmed).toMatchObject({ status: 'succeeded', mode: 'submit', receipt: { ref: 'LEND-1', summary: '已预约', changes: [] }, execution_id: pending.execution_id })
  expect(confirmed.rules.map(rule => rule.rule_id)).toEqual(['library.no_overdue_loan'])
  expect(lib.domain.desk.calls).toEqual([['M-2', 'B-1', pending.execution_id]])
})

test('confirm checks again and submits as the user stored on the execution, with an optional fact left out', async () => {
  const lib = library()
  const pending = await lib.submit(RENEW, { userId: 'M-2' })

  expect((await lib.runner.confirm(pending.execution_id, 'M-2')).status).toBe('succeeded')
  expect(lib.domain.desk.calls).toEqual([['M-2', 'no-card', pending.execution_id]])
})

test('confirm twice, or twice at once, submits only once', async () => {
  const lib = library()
  const first = await lib.submit(RESERVE, { scope: 's1:run1' })
  await lib.runner.confirm(first.execution_id, 'u1')
  expect((await lib.runner.confirm(first.execution_id, 'u1')).status).toBe('succeeded')
  const second = await lib.submit(RESERVE, { scope: 's1:run2' })

  const both = await Promise.all([lib.runner.confirm(second.execution_id, 'u1'), lib.runner.confirm(second.execution_id, 'u1')])

  expect(lib.domain.desk.calls).toHaveLength(2)
  expect(both.map(result => result.status).toSorted()).toEqual(['submitting', 'succeeded'])
})

test('confirm of an action with a nested param submits the validated params', async () => {
  const lib = library()
  const pending = await lib.submit(DEPOSIT, { params: DEPOSIT_PARAMS })

  expect((await lib.runner.confirm(pending.execution_id, 'u1')).status).toBe('succeeded')
  expect(lib.domain.desk.deposits).toEqual([['二楼', 1, '当天取']])
})

test('confirm when the stored params no longer validate expires saying so', async () => {
  const lib = library()
  const pending = await lib.submit(RESERVE)
  const entry = lib.store.entries.get(pending.execution_id)
  if (entry !== undefined) lib.store.entries.set(pending.execution_id, { ...entry, paramsJson: JSON.stringify({ params: { book_id: 7 }, notices: [], actor_context: {} }) })

  expect(await lib.runner.confirm(pending.execution_id, 'u1')).toMatchObject({ status: 'expired', reason: '参数读不回来，请重新发起' })
  expect(lib.domain.desk.calls).toEqual([])
})

test('confirm after the subject is gone expires naming it', async () => {
  const lib = library()
  const pending = await lib.submit(RESERVE)
  lib.domain.members.delete('M-2')

  expect(await lib.runner.confirm(pending.execution_id, 'u1')).toMatchObject({ status: 'expired', reason: '没有这个读者：M-2，请重新发起' })
})

test('confirm by another user is invalid and leaves the execution waiting', async () => {
  const lib = library()
  const pending = await lib.submit(RESERVE)

  expect(await lib.runner.confirm(pending.execution_id, 'u2')).toMatchObject({ status: 'invalid', reason: '没有这笔办理', execution_id: '' })
  expect(await lib.runner.confirm('no-such-execution', 'u1')).toMatchObject({ status: 'invalid', reason: '没有这笔办理' })
  expect(lib.storedOf(pending.execution_id).status).toBe('pending_confirmation')
})

test('confirm after the facts changed expires without a gateway call', async () => {
  const lib = library()
  const pending = await lib.submit(RESERVE)
  lib.domain.loans.set('M-2', [{ id: 'L-9', overdue_days: 0 }])

  expect(await lib.runner.confirm(pending.execution_id, 'u1')).toMatchObject({ status: 'expired', reason: '依据的数据变了，请重新发起' })
  expect(lib.domain.desk.calls).toEqual([])
})

test('confirm when the facts cannot be fetched keeps the execution waiting', async () => {
  const lib = library()
  const pending = await lib.submit(RESERVE)
  lib.domain.loans.delete('M-2')

  expect(await lib.runner.confirm(pending.execution_id, 'u1')).toMatchObject({ status: 'unknown', needs_confirmation: true, execution_id: pending.execution_id })
  expect(lib.storedOf(pending.execution_id).status).toBe('pending_confirmation')
})

test('confirm after a rule stopped passing expires with the rules\' conclusions', async () => {
  const lib = library()
  const pending = await lib.submit(RESERVE)
  lib.domain.loans.set('M-2', [{ id: 'L-9', overdue_days: 2 }])

  const expired = await lib.runner.confirm(pending.execution_id, 'u1')

  expect(expired).toMatchObject({ status: 'expired', reason: '规则不再通过，请重新发起' })
  expect(expired.rules).toEqual([{ rule_id: 'library.no_overdue_loan', subject_id: 'M-2', status: 'reject', reason: '有逾期', missing: [] }])
})

test('confirm after the graph version changed expires', async () => {
  const lib = library()
  const pending = await lib.submit(RESERVE)

  expect(await lib.runnerOfVersion('v2').confirm(pending.execution_id, 'u1')).toMatchObject({ status: 'expired', reason: '业务定义更新过，请重新发起' })
  expect(lib.domain.desk.calls).toEqual([])
})

// ── cancel and status ─────────────────────────────────────────────────

test('cancel then confirm does not submit', async () => {
  const lib = library()
  const pending = await lib.submit(RESERVE)

  const cancelled = await lib.runner.cancel(pending.execution_id, 'u1')

  expect(cancelled).toMatchObject({ status: 'cancelled', mode: 'cancel', next: '这一笔已取消，不会再办，告诉用户。还要办就重新 validate。notices 里的提醒要告诉用户。' })
  expect((await lib.runner.confirm(pending.execution_id, 'u1')).status).toBe('cancelled')
  expect(lib.domain.desk.calls).toEqual([])
})

test('cancel after success returns the execution as it stands and says the cancel did not happen', async () => {
  const lib = library()
  const done = await lib.submit(BORROW)

  expect(await lib.runner.cancel(done.execution_id, 'u1')).toMatchObject({ status: 'succeeded', mode: 'cancel', next: '没取消成：这一笔已经办成了。把 receipt 告诉用户，不说已取消。notices 里的提醒要告诉用户。' })
  expect(await lib.runner.cancel(done.execution_id, 'u2')).toMatchObject({ status: 'invalid', reason: '没有这笔办理' })
})

test('status reads an execution and hides another user\'s', async () => {
  const lib = library()
  const pending = await lib.submit(RESERVE)

  expect(await lib.runner.status(pending.execution_id, 'u1')).toMatchObject({ status: 'pending_confirmation', needs_confirmation: true, action: RESERVE, subject_id: 'M-2', params: { book_id: 'B-1' }, notices: ['三十天内归还'] })
  expect(await lib.runner.status(pending.execution_id, 'u2')).toMatchObject({ status: 'invalid', reason: '没有这笔办理', action: '' })
})

// ── the actor's request context on the row ────────────────────────────

test('the actor\'s context stays on the row while it waits or is uncertain, and is cleared once it settles', async () => {
  const lib = library()
  const actorContext = { token: 'SECRET' }
  const pending = await lib.submit(RESERVE, { actorContext })
  expect(lib.storedOf(pending.execution_id).request.actor_context).toEqual(actorContext)

  lib.domain.desk.raises = new RangeError('超时')
  await lib.runner.confirm(pending.execution_id, 'u1')
  expect(lib.storedOf(pending.execution_id)).toMatchObject({ status: 'uncertain', request: { actor_context: actorContext } })

  lib.domain.desk.raises = undefined
  await lib.submit(RESERVE, { scope: 's1:run2', actorContext })
  await lib.runner.confirm(pending.execution_id, 'u1')
  expect(lib.storedOf(pending.execution_id)).toMatchObject({ status: 'succeeded', request: { actor_context: {}, params: { book_id: 'B-1' } } })
})

test.each(['cancel', 'expire', 'fail'] as const)('the actor\'s context is cleared when the execution ends by %s', async (ending) => {
  const lib = library()
  const pending = await lib.submit(RESERVE, { actorContext: { token: 'SECRET' } })

  if (ending === 'cancel') await lib.runner.cancel(pending.execution_id, 'u1')
  if (ending === 'expire') await lib.runnerOfVersion('v2').confirm(pending.execution_id, 'u1')
  if (ending === 'fail') {
    lib.domain.desk.raises = bookAlreadyLent()
    await lib.runner.confirm(pending.execution_id, 'u1')
  }

  expect(lib.storedOf(pending.execution_id).request.actor_context).toEqual({})
})
