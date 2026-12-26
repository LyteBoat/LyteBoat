/**
 * @lyteboat/ontology-cli — lyteboat's ontology commands. The bundle patch
 * rides over dsh-base and the business base (@lyteboat/base): the ontology
 * row compiles the domains under `--ontology` and keeps the errors of the
 * checks. This row runs once the tree has settled, prints what the command
 * asked for as text or as one {@link LyteboatOntologyCliResult}, and exits:
 * 0 when done; 1 when a check found an error (`check`, `build`), nothing
 * matched (`search`), or the node does not exist (`impact`); 2 when the
 * directory is no ontology root. The Chinese text is the wording of the
 * engine this is ported from (`cli/ontology_commands.py`); its tables are
 * printed one row a line, tab-separated under a header line.
 * @module @lyteboat/ontology-cli
 */

import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-cmdline'
import type {
  LyteboatOntologyBuildResult,
  LyteboatOntologyCheckResult,
  LyteboatOntologyCliResult,
  LyteboatOntologyImpactResult,
  LyteboatOntologySearchResult,
} from '@lyteboat/contracts/cli'
import type { OntologyIssue } from '@lyteboat/contracts/ontology'
import type OntologyService from '@lyteboat/ontology'
import type { LyteboatOntologyCliCommand } from './startup.ts'

/** The id of the ontology row in this bundle's patch; its failure is why the directory is no ontology root. */
const ONTOLOGY_ROW_ID = 'ontology'
const ONTOLOGY_NODE_KIND_TEST = 'test'
/** A node touched only through the code has no layer of business relations; its layer column says this. */
const IMPACT_VIA_CODE = '代码引用'

/** One printed answer: the object `--result json` prints, its text, and the exit code. */
interface OntologyCliAnswer {
  result: LyteboatOntologyCliResult
  text: string
  code: number
}

/** A path of the graph, which is relative to the ontology root, as a terminal opens it: relative to the working directory when under it. */
function locationOf(root: string, filePath: string, line: number): string {
  if (filePath === '') return ''
  const path = resolve(root, filePath)
  const fromCwd = relative(process.cwd(), path)
  const shown = fromCwd.startsWith('..') || isAbsolute(fromCwd) ? path : fromCwd
  return `${shown.split(sep).join('/')}:${String(line)}`
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  return [header, ...rows].map(row => `${row.join('\t')}\n`).join('')
}

function findingsOf(issues: readonly OntologyIssue[]): Pick<LyteboatOntologyCheckResult, 'issues' | 'errors' | 'warnings'> {
  const errors = issues.filter(issue => issue.severity === 'error').length
  return { issues: [...issues], errors, warnings: issues.length - errors }
}

function issuesText(root: string, issues: readonly OntologyIssue[]): string {
  if (issues.length === 0) return '校验通过，没有错误和警告\n'
  const { errors, warnings } = findingsOf(issues)
  const blocks = issues.map((issue) => {
    const head = `${issue.code} ${issue.severity === 'error' ? '错误' : '警告'} ${locationOf(root, issue.filePath, issue.line)}`.trimEnd()
    return `${head}\n  ${issue.message}\n${issue.hint === '' ? '' : `  改法：${issue.hint}\n`}\n`
  })
  return `${blocks.join('')}${String(errors)} 处错误，${String(warnings)} 处警告\n`
}

function checkAnswer(ontology: OntologyService, root: string): OntologyCliAnswer {
  const result: LyteboatOntologyCheckResult = { command: 'check', ...findingsOf(ontology.issues()) }
  return { result, text: issuesText(root, result.issues), code: result.errors > 0 ? 1 : 0 }
}

function buildAnswer(ontology: OntologyService, root: string): OntologyCliAnswer {
  const graph = ontology.graph()
  const domains = graph.domains.map((domain) => {
    const nodeCounts: Record<string, number> = {}
    for (const node of graph.nodesOf(undefined, domain.name)) nodeCounts[node.kind] = (nodeCounts[node.kind] ?? 0) + 1
    return { ...domain, nodeCounts: Object.fromEntries(Object.entries(nodeCounts).sort(([left], [right]) => (left < right ? -1 : 1))) }
  })
  const result: LyteboatOntologyBuildResult = { command: 'build', versionId: graph.versionId, nodes: graph.nodes.length, edges: graph.edges.length, domains, ...findingsOf(ontology.issues()) }
  const rows = domains.map(domain => [domain.name, domain.label, domain.description, Object.entries(domain.nodeCounts).map(([kind, count]) => `${kind} ${String(count)}`).join('，')])
  const text = `版本 ${result.versionId}，${String(result.nodes)} 个节点，${String(result.edges)} 条边\n${table(['领域', '中文名', '说明', '节点'], rows)}${issuesText(root, result.issues)}`
  return { result, text, code: result.errors > 0 ? 1 : 0 }
}

function searchAnswer(ontology: OntologyService, query: string, limit: number | undefined): OntologyCliAnswer {
  const hits = ontology.search(query, limit === undefined ? {} : { limit }).map(({ node, matchedText }) => ({ nodeId: node.nodeId, kind: node.kind, label: node.label, matchedText, description: node.description }))
  const result: LyteboatOntologySearchResult = { command: 'search', query, hits }
  if (hits.length === 0) return { result, text: '没有找到\n', code: 1 }
  return { result, text: table(['ID', '种类', '中文名', '命中的字', '说明'], hits.map(hit => [hit.nodeId, hit.kind, hit.label, hit.matchedText, hit.description])), code: 0 }
}

function impactAnswer(ontology: OntologyService, root: string, nodeId: string): OntologyCliAnswer {
  if (ontology.graph().node(nodeId) === undefined) {
    return { result: { command: 'impact', nodeId, found: false, nodes: [], codeNodes: [], truncated: false }, text: `没有这个节点：${nodeId}\n`, code: 1 }
  }
  const impact = ontology.impact(nodeId)
  const routes = new Map(impact.routes.map(route => [route.nodeId, route]))
  const nodes = impact.nodes.map((node) => {
    const route = routes.get(node.nodeId)
    return { nodeId: node.nodeId, kind: node.kind, label: node.label, depth: route?.depth ?? 0, viaId: route?.viaId ?? '', filePath: node.filePath, line: node.startLine }
  })
  const codeNodes = impact.codeNodes.map(codeNode => ({ nodeId: codeNode.nodeId, filePath: codeNode.filePath, line: codeNode.startLine }))
  const result: LyteboatOntologyImpactResult = { command: 'impact', nodeId, found: true, nodes, codeNodes, truncated: impact.truncated }
  const rows = [
    ...nodes.map(node => [node.nodeId, node.kind === ONTOLOGY_NODE_KIND_TEST ? '测试' : node.kind, node.label, node.depth > 0 ? String(node.depth) : IMPACT_VIA_CODE, node.viaId, locationOf(root, node.filePath, node.line)]),
    ...codeNodes.map(codeNode => [codeNode.nodeId, '代码', '', IMPACT_VIA_CODE, '', locationOf(root, codeNode.filePath, codeNode.line)]),
  ]
  return { result, text: `${table(['ID', '种类', '中文名', '层', '经过', '位置'], rows)}${impact.truncated ? '牵连的代码太多，只列了一部分\n' : ''}`, code: 0 }
}

function answerOf(ontology: OntologyService, root: string, command: LyteboatOntologyCliCommand): OntologyCliAnswer {
  switch (command.kind) {
    case 'check': return checkAnswer(ontology, root)
    case 'build': return buildAnswer(ontology, root)
    case 'search': return searchAnswer(ontology, command.query, command.limit)
    case 'impact': return impactAnswer(ontology, root, command.nodeId)
  }
}

/** Why the ontology row did not start: the compiler's refusal of the directory. */
async function ontologyRowFailure(ctx: Context): Promise<string> {
  for (const entry of ctx.loader.entries()) {
    if (entry.options.id !== ONTOLOGY_ROW_ID) continue
    try {
      await entry.fiber?.await()
    } catch (error: unknown) {
      return error instanceof Error ? error.message : String(error)
    }
  }
  return 'the ontology row did not start'
}

export default class LyteboatOntologyCliRunner {
  /** The invocation; the ontology is read once the tree has settled, since a directory that is no ontology root leaves its row failed. */
  static inject = ['lyteboatOntologyCliStartup']

  /**
   * Answer the command, print, and exit with the result.
   * @param ctx - plugin context carrying the invocation, the loader, and the launcher's exit request.
   */
  constructor(ctx: Context) {
    const exit = ctx.get('appExit')
    if (exit === undefined) throw new Error('lyteboat-ontology: the launcher must provide ctx.appExit before the tree mounts')
    void (async () => {
      await ctx.get('loader')?.await()
      const { command, ontologyRoot, result: format } = ctx.lyteboatOntologyCliStartup
      const ontology = ctx.get('ontology')
      if (ontology === undefined || !ontology.isLoaded) {
        // The launcher's CLI output: why the directory is no ontology root.
        process.stderr.write(`lyteboat: ${await ontologyRowFailure(ctx)}\n`)
        exit(2)
        return
      }
      try {
        const answer = answerOf(ontology, ontologyRoot, command)
        // A command writes no run, but the engine's pending writes of the run log end before the process does.
        await ontology.settled()
        process.stdout.write(format === 'json' ? `${JSON.stringify(answer.result)}\n` : answer.text)
        exit(answer.code)
      } catch (error: unknown) {
        process.stderr.write(`lyteboat: ${error instanceof Error ? error.message : String(error)}\n`)
        exit(2)
      }
    })()
  }
}
