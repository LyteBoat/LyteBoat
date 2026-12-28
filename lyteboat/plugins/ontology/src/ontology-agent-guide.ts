/**
 * The ontology's part of an agent's system prompt: the catalog of the
 * agent's domains and how to use the three tools. The Chinese text is the
 * model-facing wording of the engine this is ported from
 * (`ontology_agent_tools.py`), kept character for character.
 * @module @lyteboat/ontology/ontology-agent-guide
 */

import { ONTOLOGY_DISCOVER_TOOL_NAME, ONTOLOGY_EXECUTE_TOOL_NAME, ONTOLOGY_QUERY_TOOL_NAME } from '@lyteboat/contracts/ontology'
import { renderOntologyDomainCatalog } from './ontology-domain-catalog.ts'
import type { OntologyGraph } from './ontology-graph.ts'

const ONTOLOGY_USAGE = '用法：\n'
  + `- 查、算、判用 ${ONTOLOGY_QUERY_TOOL_NAME}：target 填目录里的 ID，`
  + 'subject_id 填这条入口所属对象的编号（见对象那一行），params 照「输入」填，数字不带引号。'
  + '读关系时 target 填「对象 ID.关系名」。'
  + '用户只说了名称没给编号：对象那一行标了 find 的，target 填对象、find 填名称先找。\n'
  + `- 办动作用 ${ONTOLOGY_EXECUTE_TOOL_NAME}：先 validate，再 submit。`
  + '不用确认的动作可以直接 submit，它自己会先核对，没过不会办。'
  + '标「提交前要用户确认」的动作由用户在页面上确认，不替用户确认，不重复提交；'
  + '用户说不办了，用 cancel 带 execution_id 取消还在等确认的那一笔。\n'
  + '- 结果里的 next 写着下一步怎么做，照它走。\n'
  + '- 数字和结论只用工具交回的。unknown 不等于能，也不等于不能，照实说缺什么。\n'
  + '- forbidden 是当前用户不能看、不能办这个对象：把 reason 告诉用户，不换别的入口再试。'
  + '目录里标「读和办之前自动判」的规则由引擎自己判，不用先查它。\n'
  + '- 缺输入就问用户，不替用户填，不猜编号。\n'
  + `- 目录里找不到入口，再用 ${ONTOLOGY_DISCOVER_TOOL_NAME} 搜，`
  + '搜索词写业务词，不写整句。目录和搜索都没有合适的，告诉用户办不了。\n'
  + '- 目录不列业务字典（上限、门槛这类定好的数）：先搜到它的 ID，'
  + `再用 ${ONTOLOGY_QUERY_TOOL_NAME} 读它的值，target 填这个 ID，不填 subject_id。`

/**
 * The paragraph for the system prompt: the catalog of the domains, then the tools' usage.
 * @param graph - the compiled graph.
 * @param domains - the agent's domains.
 * @returns the text.
 * @throws when a name is not a domain of the graph.
 */
export function renderOntologyAgentGuide(graph: OntologyGraph, domains: readonly string[]): string {
  return '下面是你能查、能算、能判、能办的业务目录，按对象分组。'
    + '对象那一行写着它的编号叫什么，底下缩进的是它的关系和挂在它上面的动作、规则、计算。\n\n'
    + `${renderOntologyDomainCatalog(graph, domains)}\n\n`
    + ONTOLOGY_USAGE
}
