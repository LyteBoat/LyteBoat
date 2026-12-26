/**
 * `ontology_execute`: validate an action, submit it, read where an execution
 * stands, or cancel one that waits for its user. The tool hands the model's
 * arguments to the execute runner and the runner's result back; it makes no
 * business judgement of its own. An execution that waits for its user rides
 * the result's `meta.lyteboat.pendingConfirmation`, which a page reads and
 * the model never sees. The Chinese texts are the reference implementation's,
 * kept verbatim so the model reads the same tool in both.
 * @module @lyteboat/ontology/ontology-execute-tool
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@lyteboat/contracts'
import { ONTOLOGY_DISCOVER_TOOL_NAME, ONTOLOGY_EXECUTE_TOOL_NAME } from '@lyteboat/contracts/ontology'
import type { OntologyExecutionResult, OntologyExecutionStatus, OntologyPendingConfirmation } from '@lyteboat/contracts/ontology'
import type { OntologyActor } from './ontology-actor.ts'
import type { OntologyExecuteRunner } from './ontology-execute-runner.ts'
import { ontologyExecutionOutcome, ontologyExecutionResultOf } from './ontology-execution-results.ts'
import { isOntologyNodeInternal } from './ontology-graph.ts'
import type { OntologyGraph } from './ontology-graph.ts'
import { OntologyInternalNames } from './ontology-internal-names.ts'
import { ontologyResultForModel } from './ontology-result-presenter.ts'

/** Who calls the tool, read from the calling agent's session. */
export interface OntologyExecuteToolCaller {
  /** The current user; absent when the session names none. */
  readonly actor: OntologyActor | undefined
  readonly sessionId: string
  /** The scope inside which a repeated submit is the same execution: one request of the session. */
  readonly requestScope: string
}

/** What the tool reads from outside the engine. */
export interface OntologyExecuteToolDeps {
  /**
   * @param exec - the tool's run context.
   * @returns who calls.
   */
  callerOf(exec: ToolRunContext): OntologyExecuteToolCaller
}

type OntologyExecuteToolValue = { result: JsonValue; pendingConfirmation: JsonValue }

// With params that failed validation no rule was judged, and the result names only what the caller wrote: replacing a name there would hide which input is missing.
const STATUSES_NAMING_ONLY_CALLER_INPUT: ReadonlySet<OntologyExecutionStatus> = new Set(['invalid', 'missing_input'])

const EXECUTE_MODES = ['validate', 'submit', 'status', 'cancel'] as const

interface OntologyExecuteToolArgs {
  mode: typeof EXECUTE_MODES[number]
  action?: string
  subject_id?: string
  params?: { [key: string]: JsonValue }
  execution_id?: string
}

/**
 * Define `ontology_execute` for an agent that names domains. The tool sees
 * only those domains, and an internal action reads as one the catalog does
 * not have.
 * @param graph - the compiled graph.
 * @param runner - the agent's execute runner.
 * @param domains - the domains the agent names.
 * @param deps - how the caller is read.
 * @returns the tool definition.
 */
export function createOntologyExecuteTool(graph: OntologyGraph, runner: OntologyExecuteRunner, domains: readonly string[], deps: OntologyExecuteToolDeps): ToolDefinition {
  const visibleDomains = new Set(domains)
  const internalNames = new OntologyInternalNames(graph, domains)

  const pendingConfirmationOf = (result: OntologyExecutionResult): OntologyPendingConfirmation => ({
    executionId: result.execution_id,
    action: result.action,
    actionLabel: graph.node(result.action)?.label ?? '',
    subjectId: result.subject_id,
    params: { ...result.params },
    notices: [...result.notices],
  })

  const executed = async (args: OntologyExecuteToolArgs, caller: OntologyExecuteToolCaller): Promise<OntologyExecutionResult> => {
    const action = (args.action ?? '').trim()
    const subjectId = (args.subject_id ?? '').trim()
    const executionId = (args.execution_id ?? '').trim()
    const userId = caller.actor?.userId ?? ''
    const answered = (status: OntologyExecutionStatus, reason: string): OntologyExecutionResult =>
      ontologyExecutionResultOf(ontologyExecutionOutcome({ actionId: action, subjectId, mode: args.mode, status, reason }))
    if (args.mode === 'status') {
      if (executionId === '') return answered('invalid', 'status 要填 execution_id')
      if (userId === '') return answered('unknown', '不知道当前用户是谁，看不了办理状态')
      return runner.status(executionId, userId)
    }
    if (args.mode === 'cancel') {
      if (executionId === '') return answered('invalid', 'cancel 要填 execution_id')
      if (userId === '') return answered('unknown', '不知道当前用户是谁，不能取消')
      // The same method the cancel route calls: only the user's own waiting execution becomes cancelled.
      return runner.cancel(executionId, userId)
    }
    const node = graph.node(action)
    // An internal action reads as one the catalog does not have, so its existence does not show.
    if (node === undefined || !visibleDomains.has(node.domain) || isOntologyNodeInternal(node)) {
      return answered('invalid', `目录里没有 ${action !== '' ? action : '（没填 action）'}。ID 分大小写，不确定时先用 ${ONTOLOGY_DISCOVER_TOOL_NAME} 搜`)
    }
    if (node.kind !== 'action') return answered('invalid', `${action} 是 ${node.kind}，${ONTOLOGY_EXECUTE_TOOL_NAME} 只办动作`)
    if (subjectId === '') return answered('invalid', '要填 subject_id：办的是哪一个对象')
    const params = args.params ?? {}
    if (args.mode === 'validate') return runner.validate(action, subjectId, params, caller.actor)
    if (caller.actor === undefined) return answered('unknown', '不知道当前用户是谁，不能提交')
    return runner.submit(action, subjectId, params, { requestScope: caller.requestScope, sessionId: caller.sessionId, userId, actorContext: caller.actor.context })
  }

  return defineTool({
    name: ONTOLOGY_EXECUTE_TOOL_NAME,
    description: '办业务目录里的一个动作。validate 只核对，不会真办；submit 提交，它自己也先核对，没过不会办；status 看一笔办理到哪一步了；cancel 取消一笔还在等用户确认的办理，用户说不办了才用。next 写着下一步怎么做。',
    parameters: {
      mode: { type: 'string', enum: EXECUTE_MODES, required: true, description: 'validate 核对；submit 提交；status 看办理状态；cancel 取消还在等确认的办理' },
      action: { type: 'string', description: 'validate 和 submit 时必填。动作的 ID，取自系统提示词的目录或 ontology_discover 的结果' },
      subject_id: { type: 'string', description: 'validate 和 submit 时必填。办的是哪一个对象：它在业务里的编号，不是目录里的 ID' },
      params: { type: 'object', additionalProperties: true, description: '动作的输入，键是输入的名字，照目录里这个动作的「输入」填' },
      execution_id: { type: 'string', description: 'status 和 cancel 时必填。submit 交回的 execution_id' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { result: { type: 'json', required: true }, pendingConfirmation: { type: 'json', required: true } },
      },
      render: (_args, value) => [{ type: 'text', text: ontologyResultForModel(value.result) }],
      presentationMeta: (_args, value): JsonValue => (value.pendingConfirmation === null ? {} : { lyteboat: { pendingConfirmation: value.pendingConfirmation } }),
    },
    execute: async (args, exec): Promise<OntologyExecuteToolValue> => {
      const result = await executed(args, deps.callerOf(exec))
      const isWaiting = args.mode === 'submit' && result.status === 'pending_confirmation'
      // A required internal rule is still judged and its reason stays in `reason`; the model is not shown an internal node's name.
      const shown = STATUSES_NAMING_ONLY_CALLER_INPUT.has(result.status) ? result : internalNames.withoutInternalNames(result)
      // The result is the runner's plain JSON; its interface only lacks an index signature.
      return { result: shown as unknown as JsonValue, pendingConfirmation: isWaiting ? pendingConfirmationOf(result) : null }
    },
  })
}
