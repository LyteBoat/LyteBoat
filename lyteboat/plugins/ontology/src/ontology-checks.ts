/**
 * The static checks of an ontology: what a declaration gets wrong is reported
 * before the load, with the file, the line, and how to fix it. The Chinese
 * messages are the wording of the engine this is ported from
 * (`ontology_checks.py`); a hint names the TypeScript way to fix it.
 *
 * W101 calls a rule tested when a test of the code graph reaches it within
 * three layers of calls and references. E007 follows calls and references
 * `ONTOLOGY_PURITY_CHECK_DEPTH` layers down. E010 compares numbers only, both
 * ends inside the range. E011 asks whether an object's, a link's, a
 * calculation's, or a business dictionary entry's fact name takes one the
 * engine keeps. W103 asks whether an object says who may read it. W104 asks
 * for a description on every field a model fills. W105 asks whether a rule or
 * a calculation calls a function outside the ontology root, where E007 cannot
 * see.
 * @module @lyteboat/ontology/ontology-checks
 */

import { builtinModules } from 'node:module'
import type { JsonValue } from '@lyteboat/contracts'
import { ONTOLOGY_ASSET_KINDS } from '@lyteboat/contracts/ontology'
import type { OntologyGraphNodeData, OntologyIssue } from '@lyteboat/contracts/ontology'
import { findTsCodeCallees } from './code-graph/index.ts'
import type { TsCodeGraph } from './code-graph/index.ts'
import { ONTOLOGY_LINK_FETCHER_PREFIX, ONTOLOGY_OBJECT_FETCHER_NAME, ontologyDeclarationOf } from './ontology-declarations.ts'
import type { OntologyActionDeclaration, OntologyFact, OntologyFunctionDeclaration } from './ontology-declarations.ts'
import { mergeOntologyEntryInputs } from './ontology-entry-inputs.ts'
import { bindOntologyFacts, ONTOLOGY_ACTOR_NAME, ONTOLOGY_CALLER_PARAMS_NAME, ONTOLOGY_IDEMPOTENCY_KEY_NAME, ontologyFactNameOfObjectType } from './ontology-fact-binding.ts'
import type { OntologyFactSource } from './ontology-fact-binding.ts'
import { ONTOLOGY_NODE_KIND_LINK, ontologyNodeInputs } from './ontology-graph.ts'
import type { OntologyGraph } from './ontology-graph.ts'
import type { OntologyAsset, OntologyRegistry } from './ontology-registry.ts'

const ONTOLOGY_PURITY_CHECK_DEPTH = 5
/**
 * A rule and a calculation are pure: fetching is a provider's and submitting
 * a gateway's, so these modules and globals have no place in their code. An
 * entry is a module specifier, or `globalThis#name` for a global.
 */
const ONTOLOGY_NETWORK_MODULES: readonly string[] = [
  'node:http', 'node:https', 'node:http2', 'node:net', 'node:tls', 'node:dgram', 'node:dns',
  'http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns',
  'undici', 'axios', 'got', 'node-fetch', 'ky', 'ws', '@grpc/grpc-js',
  'globalThis#fetch', 'globalThis#WebSocket', 'globalThis#XMLHttpRequest', 'globalThis#EventSource',
]
/** The names a fact may not take. */
const ONTOLOGY_RESERVED_FACT_NAMES: readonly string[] = [ONTOLOGY_CALLER_PARAMS_NAME, ONTOLOGY_IDEMPOTENCY_KEY_NAME, ONTOLOGY_ACTOR_NAME]
/** A call into these is no W105: Node's networking modules are E007's, and this engine and zod fetch nothing for a rule. */
const TRUSTED_OUTSIDE_PACKAGES: ReadonlySet<string> = new Set([...builtinModules, '@lyteboat/ontology', '@lyteboat/contracts', 'zod', 'globalThis'])
const FACT_FUNCTION_KINDS = ['rule', 'calculation', 'action'] as const
const PURITY_CHECKED_KINDS: readonly string[] = ['rule', 'calculation', 'provider']
const DESCRIBED_KINDS: readonly string[] = ['object', 'action', 'calculation', 'rule']
const UNBOUND_FACT_HINT = '规则和计算的 facts 能指向：主对象、主对象的关系、挂在同一个对象上的计算、本领域的业务字典、ontologyParams() 和 ontologyActor；'
  + '动作的 facts 还能指向业务接口和 ontologyIdempotencyKey，不能用 ontologyParams()'

type FieldDetail = Readonly<Record<string, JsonValue>>
type OntologyEntryDeclaration = OntologyFunctionDeclaration | OntologyActionDeclaration

function isFieldDetail(value: JsonValue | undefined): value is FieldDetail {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function entryDeclarationOf(asset: OntologyAsset): OntologyEntryDeclaration | undefined {
  const declaration = asset.declaration
  return declaration.kind === 'rule' || declaration.kind === 'calculation' || declaration.kind === 'action' ? declaration : undefined
}

/** The module specifier of an import target written `specifier#name`. */
function specifierOf(importTarget: string): string {
  return importTarget.startsWith('globalThis#') ? importTarget : importTarget.split('#')[0] ?? importTarget
}

/** The package of a module specifier: `@scope/name`, `name`, or a `node:` builtin without its prefix. */
function packageOf(specifier: string): string {
  const withoutPrefix = specifier.startsWith('node:') ? specifier.slice('node:'.length) : specifier.split('#')[0] ?? specifier
  const parts = withoutPrefix.split('/')
  return withoutPrefix.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0] ?? withoutPrefix
}

function networkModuleOf(importTarget: string): string | undefined {
  const specifier = specifierOf(importTarget)
  return ONTOLOGY_NETWORK_MODULES.find(module => specifier === module || specifier.startsWith(`${module}/`))
}

/** What one run of the checks shares: the registry, the graph, and the providers by the object they serve. */
class OntologyCheckRun {
  readonly providersByObject = new Map<string, OntologyAsset[]>()

  constructor(readonly registry: OntologyRegistry, readonly graph: OntologyGraph) {
    for (const provider of registry.assets('provider')) {
      if (provider.declaration.kind !== 'provider') continue
      const served = registry.assetOf(provider.declaration.serves)
      if (served !== undefined) this.providersByObject.set(served.assetId, [...this.providersByObject.get(served.assetId) ?? [], provider])
    }
  }

  error(code: string, nodeId: string, message: string, hint: string): OntologyIssue {
    return this.issue(code, 'error', nodeId, message, hint)
  }

  warning(code: string, nodeId: string, message: string, hint: string): OntologyIssue {
    return this.issue(code, 'warning', nodeId, message, hint)
  }

  /** Rules, calculations, and actions: the three whose function takes facts. */
  factAssets(): OntologyAsset[] {
    return FACT_FUNCTION_KINDS.flatMap(kind => this.registry.assets(kind))
  }

  private issue(code: string, severity: OntologyIssue['severity'], nodeId: string, message: string, hint: string): OntologyIssue {
    const node = this.graph.node(nodeId)
    return { code, severity, message, nodeId, filePath: node?.filePath ?? '', line: node?.startLine ?? 0, hint }
  }
}

function duplicateIds(run: OntologyCheckRun): OntologyIssue[] {
  const { codeGraph } = run.graph
  return run.registry.duplicates.map((duplicate) => {
    const name = duplicate.assetId.slice(duplicate.assetId.indexOf('.') + 1)
    const codeNode = codeGraph.node(`${duplicate.secondModule}.${name}`) ?? codeGraph.node(duplicate.secondModule)
    return {
      code: 'E001',
      severity: 'error',
      message: `${duplicate.assetId} 声明了两次：${duplicate.firstModule} 和 ${duplicate.secondModule}`,
      nodeId: duplicate.assetId,
      filePath: codeNode === undefined ? '' : run.graph.node(duplicate.assetId)?.filePath ?? '',
      line: codeNode?.startLine ?? 0,
      hint: '一个领域里名字不能重复，给其中一个改名',
    }
  })
}

function unregisteredLinkTargets(run: OntologyCheckRun): OntologyIssue[] {
  return run.graph.nodesOf([ONTOLOGY_NODE_KIND_LINK])
    .filter(node => node.detail['target'] === '')
    .map(node => run.error('E002', node.nodeId, `关系 ${node.nodeId} 指向的类型没有登记`, '关系指向的对象要用 ontologyObject 声明并导出，并且和这个对象在同一个领域'))
}

function dataSourceIssue(run: OntologyCheckRun, asset: OntologyAsset, source: Pick<OntologyFactSource, 'kind' | 'refId'>): OntologyIssue | undefined {
  if (source.kind !== 'subject' && source.kind !== 'link') return undefined
  const objectId = source.kind === 'subject' ? source.refId : source.refId.slice(0, source.refId.lastIndexOf('.'))
  const linkName = source.kind === 'subject' ? '' : source.refId.slice(source.refId.lastIndexOf('.') + 1)
  const [provider] = run.providersByObject.get(objectId) ?? []
  if (provider === undefined || provider.declaration.kind !== 'provider') {
    return run.error('E003', objectId, `对象 ${objectId} 没有数据源，${asset.assetId} 要读它`, '写一个 ontologyProvider({ serves: 这个对象 }, class { … }) 的类，实现 get')
  }
  const { fetcherNames } = provider.declaration
  if (!fetcherNames.has(ONTOLOGY_OBJECT_FETCHER_NAME)) {
    return run.error('E003', objectId, `对象 ${objectId} 的数据源 ${provider.assetId} 没有 get 方法，${asset.assetId} 要读它`, '在数据源上加 async get(ids)')
  }
  const method = `${ONTOLOGY_LINK_FETCHER_PREFIX}${linkName}`
  if (linkName !== '' && !fetcherNames.has(method)) {
    return run.error('E003', source.refId, `关系 ${source.refId} 没法取数：数据源 ${provider.assetId} 没有 ${method} 方法，${asset.assetId} 要读它`, `在数据源上加 async ${method}(subjects)`)
  }
  return undefined
}

function missingDataSources(run: OntologyCheckRun): OntologyIssue[] {
  const issues: OntologyIssue[] = []
  for (const [objectId, providers] of run.providersByObject) {
    if (providers.length > 1) {
      issues.push(run.error('E003', objectId, `对象 ${objectId} 有 ${providers.length} 个数据源：${providers.map(provider => provider.assetId).join('、')}`, '一个对象类型只留一个数据源'))
    }
  }
  const reported = new Set<string>()
  for (const asset of run.factAssets()) {
    const sources: Pick<OntologyFactSource, 'kind' | 'refId'>[] = [
      ...bindOntologyFacts(run.registry, asset),
      // An object an input refers to by id is fetched through its provider, as the subject is.
      ...[...mergeOntologyEntryInputs(run.registry, asset).references.values()].map(reference => ({ kind: 'subject' as const, refId: reference.objectType.assetId })),
    ]
    for (const source of sources) {
      const issue = dataSourceIssue(run, asset, source)
      if (issue === undefined || reported.has(issue.nodeId)) continue
      reported.add(issue.nodeId)
      issues.push(issue)
    }
  }
  return issues
}

function declaredFactOf(declaration: OntologyEntryDeclaration, key: string): OntologyFact | undefined {
  const fact = declaration.facts[key]
  return fact?.ontologyKind === 'optional' ? fact.fact : fact
}

function unboundFacts(run: OntologyCheckRun): OntologyIssue[] {
  const issues: OntologyIssue[] = []
  for (const asset of run.factAssets()) {
    const declaration = entryDeclarationOf(asset)
    if (declaration === undefined) continue
    const isGuard = declaration.kind === 'rule' && declaration.guard
    for (const source of bindOntologyFacts(run.registry, asset)) {
      if (isGuard && source.kind === 'caller_params') {
        issues.push(run.error(
          'E004', asset.assetId,
          `守卫规则 ${asset.assetId} 不能要 ${source.name}：读和办之前由引擎自动判它，没有调用方给它输入`,
          '守卫规则要的事实只能来自对象、关系、计算、业务字典和 actor',
        ))
      } else if (source.kind === 'unresolved' && declaredFactOf(declaration, source.key)?.ontologyKind !== 'gateway') {
        // An unregistered gateway is E008's.
        issues.push(run.error('E004', asset.assetId, `${asset.assetId} 的事实 ${source.key} 找不到来源`, UNBOUND_FACT_HINT))
      }
    }
  }
  return issues
}

function conflictingInputs(run: OntologyCheckRun): OntologyIssue[] {
  const issues: OntologyIssue[] = []
  for (const asset of run.factAssets()) {
    const inputs = mergeOntologyEntryInputs(run.registry, asset)
    for (const conflict of inputs.conflicts) {
      issues.push(run.error(
        'E004', asset.assetId,
        `${asset.assetId} 的输入合不到一起：${conflict}`,
        '同一个名字的输入在入口和它依赖的计算、规则里要写成同一种类型；动作依赖的规则要的输入，动作要有同名的字段',
      ))
    }
    for (const referenceIssue of inputs.referenceIssues) {
      issues.push(run.error(
        'E004', asset.assetId,
        `${asset.assetId} 的对象引用用不了：${referenceIssue}`,
        '对象引用只能是最外层的字段，写成 ontologyRef(X)、ontologyRef(X).optional() 或 z.array(ontologyRef(X))，X 是登记过的对象类型；'
        + '引用内部对象时，给它写守卫规则，或者在主对象上加一条指向它的关系',
      ))
    }
  }
  return issues
}

/** A path from `start` back to `start`; empty when there is none. */
function cycleThrough(start: string, dependsOn: ReadonlyMap<string, readonly string[]>): string[] {
  const stack: [current: string, path: string[]][] = [[start, [start]]]
  const visited = new Set<string>()
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    const [current, path] = top
    for (const target of dependsOn.get(current) ?? []) {
      if (target === start) return path
      if (visited.has(target)) continue
      visited.add(target)
      stack.push([target, [...path, target]])
    }
  }
  return []
}

function cycleIssues(run: OntologyCheckRun, dependsOn: ReadonlyMap<string, readonly string[]>, what: string, hint: string): OntologyIssue[] {
  const issues: OntologyIssue[] = []
  const reported = new Set<string>()
  for (const start of dependsOn.keys()) {
    const cycle = cycleThrough(start, dependsOn)
    const cycleKey = [...cycle].sort().join('\n')
    if (cycle.length === 0 || reported.has(cycleKey)) continue
    reported.add(cycleKey)
    issues.push(run.error('E005', start, `${what}循环依赖：${[...cycle, cycle[0]].join(' → ')}`, hint))
  }
  return issues
}

function dependencyCycles(run: OntologyCheckRun): OntologyIssue[] {
  const reads = new Map(run.registry.assets('calculation').map(asset => [
    asset.assetId,
    bindOntologyFacts(run.registry, asset).filter(source => source.kind === 'calculation').map(source => source.refId),
  ]))
  const requires = new Map<string, string[]>()
  for (const asset of run.registry.assets('rule')) {
    if (asset.declaration.kind !== 'rule') continue
    requires.set(asset.assetId, asset.declaration.requires.flatMap((required) => {
      const rule = run.registry.assetOf(required)
      return rule === undefined ? [] : [rule.assetId]
    }))
  }
  return [
    ...cycleIssues(run, reads, '计算', '把其中一条计算改成不读另一条'),
    ...cycleIssues(run, requires, '规则', '把其中一条规则的 requires 里去掉另一条'),
  ]
}

/** How an unregistered value in `requires` is named in a report. */
function nameOfDeclared(declared: object): string {
  const declaration = ontologyDeclarationOf(declared)
  if (declaration === undefined) return '一项没有声明的值'
  return declaration.kind === 'business_dictionary' ? declaration.entry.label : declaration.label
}

function requiredRules(run: OntologyCheckRun): OntologyIssue[] {
  const issues: OntologyIssue[] = []
  for (const entry of [...run.registry.assets('action'), ...run.registry.assets('rule')]) {
    const declaration = entryDeclarationOf(entry)
    if (declaration === undefined) continue
    // What an action's fields refer to; a rule cannot judge for another object, so it has none.
    const referenced = declaration.kind === 'action' ? [...mergeOntologyEntryInputs(run.registry, entry).references.values()].map(reference => reference.objectType.declared) : []
    for (const required of declaration.requires) {
      const rule = run.registry.assetOf(required)
      if (rule === undefined || rule.declaration.kind !== 'rule') {
        issues.push(run.error('E006', entry.assetId, `${entry.assetId} 的 requires 里的 ${nameOfDeclared(required)} 不是登记过的规则`, 'requires 里只放 ontologyRule 声明并导出的规则，并且放在领域目录里'))
      } else if (rule.declaration.on !== declaration.on && !referenced.includes(rule.declaration.on)) {
        issues.push(run.error(
          'E006', entry.assetId,
          `${entry.assetId} 要过的规则 ${rule.assetId} 判的是别的对象`,
          '规则 requires 的规则要和它挂在同一个对象上；动作 requires 的规则要挂在动作的主对象上，或者挂在动作字段引用的对象类型上',
        ))
      }
    }
  }
  return issues
}

/** A node, its members at every level, and what they call and reference downwards. */
function reachedCodeIds(codeGraph: TsCodeGraph, codeNodeId: string): Set<string> {
  const members = [codeNodeId]
  for (let index = 0; index < members.length; index += 1) {
    members.push(...codeGraph.outgoingEdges(members[index] ?? '', ['contains']).map(edge => edge.targetId))
  }
  const reached = new Set(members)
  for (const member of members) {
    for (const neighbor of findTsCodeCallees(codeGraph, member, ONTOLOGY_PURITY_CHECK_DEPTH)) reached.add(neighbor.node.nodeId)
  }
  return reached
}

function reaches(reached: ReadonlySet<string>, codeNodeId: string): boolean {
  return [...reached].some(item => item === codeNodeId || item.startsWith(`${codeNodeId}.`))
}

function impureCode(run: OntologyCheckRun): OntologyIssue[] {
  const issues: OntologyIssue[] = []
  const gateways = run.graph.nodesOf(['gateway'])
  const providers = run.graph.nodesOf(['provider'])
  const { codeGraph } = run.graph
  for (const node of run.graph.nodesOf(PURITY_CHECKED_KINDS)) {
    if (node.codeNodeId === '') continue
    const isProvider = node.kind === 'provider'
    const reached = reachedCodeIds(codeGraph, node.codeNodeId)
    for (const forbidden of isProvider ? gateways : [...gateways, ...providers]) {
      if (forbidden.codeNodeId === '' || !reaches(reached, forbidden.codeNodeId)) continue
      issues.push(run.error(
        'E007', node.nodeId,
        `${node.nodeId} 的代码用到了${forbidden.kind === 'gateway' ? '业务接口' : '数据源'} ${forbidden.nodeId}`,
        '要的事实写进 facts 由引擎取；写操作只放在动作的 submit 里',
      ))
    }
    if (isProvider) continue
    const used = new Set(codeGraph.unresolvedReferences.flatMap((reference) => {
      const module = reference.isExternal && reached.has(reference.sourceId) ? networkModuleOf(reference.importTarget) : undefined
      return module === undefined ? [] : [module]
    }))
    for (const module of [...used].sort()) {
      issues.push(run.error('E007', node.nodeId, `${node.nodeId} 的代码用到了网络库 ${module}`, '规则和计算是纯函数，取数放到数据源里'))
    }
  }
  return issues
}

function submitFunctions(run: OntologyCheckRun): OntologyIssue[] {
  const issues: OntologyIssue[] = []
  for (const action of run.registry.assets('action')) {
    if (action.declaration.kind !== 'action') continue
    for (const [key, fact] of Object.entries(action.declaration.facts)) {
      const declared = fact.ontologyKind === 'optional' ? fact.fact : fact
      if (declared.ontologyKind === 'gateway' && run.registry.assetOf(declared) === undefined) {
        issues.push(run.error('E008', action.assetId, `动作 ${action.assetId} 的事实 ${key} 要的业务接口没有登记`, 'ontologyGateway 声明的类要从领域目录里导出'))
      }
    }
  }
  return issues
}

function assetsWithoutCode(run: OntologyCheckRun): OntologyIssue[] {
  const assetKinds: readonly string[] = ONTOLOGY_ASSET_KINDS
  return run.graph.nodes
    .filter(node => assetKinds.includes(node.kind) && node.codeNodeId === '')
    .map(node => run.error('E009', node.nodeId, `${node.nodeId} 在扫描到的代码里找不到定义`, '声明要写在领域目录里模块的顶层，写成 export const 名字 = ontology…(…)'))
}

function businessDictionariesOutOfBounds(run: OntologyCheckRun): OntologyIssue[] {
  const issues: OntologyIssue[] = []
  for (const entry of run.registry.assets('business_dictionary')) {
    if (entry.declaration.kind !== 'business_dictionary') continue
    const { value, bounds } = entry.declaration.entry
    if (bounds === undefined || typeof value !== 'number') continue
    const [low, high] = bounds
    if (value < low || value > high) {
      issues.push(run.error('E010', entry.assetId, `业务字典 ${entry.assetId} 的值 ${value} 不在取值范围 ${low} 到 ${high} 里`, '把值改到范围里，或者改 bounds'))
    }
  }
  return issues
}

function reservedFactNames(run: OntologyCheckRun): OntologyIssue[] {
  const issues: OntologyIssue[] = []
  const hint = `${ONTOLOGY_RESERVED_FACT_NAMES.join('、')} 是引擎留着用的事实名，换一个名字`
  for (const asset of run.registry.assets()) {
    const declaration = asset.declaration
    const taken: [what: string, name: string][] = []
    if (declaration.kind === 'object') {
      taken.push(['对象', ontologyFactNameOfObjectType(asset.name)], ...Object.keys(declaration.links).map((linkName): [string, string] => ['关系', linkName]))
    } else if (declaration.kind === 'calculation') {
      taken.push(['计算', asset.name])
    } else if (declaration.kind === 'business_dictionary') {
      taken.push(['业务字典', asset.name.toLowerCase()])
    }
    for (const [what, name] of taken) {
      if (ONTOLOGY_RESERVED_FACT_NAMES.includes(name)) issues.push(run.error('E011', asset.assetId, `${asset.assetId} 的${what}在事实名里写作 ${name}，和保留名撞了`, hint))
    }
  }
  return issues
}

function untestedRules(run: OntologyCheckRun): OntologyIssue[] {
  return run.graph.nodesOf(['rule'])
    .filter(node => run.graph.incomingEdges(node.nodeId, ['covers']).length === 0)
    .map(node => run.warning('W101', node.nodeId, `规则 ${node.nodeId} 没有测试调用`, '在领域的 tests/ 里写一条直接或经辅助函数调用它的测试'))
}

function missingTexts(node: OntologyGraphNodeData): string[] {
  return [...node.label === '' ? ['中文名'] : [], ...node.description === '' ? ['说明'] : []]
}

function undescribedAssets(run: OntologyCheckRun): OntologyIssue[] {
  return run.graph.nodesOf(DESCRIBED_KINDS).flatMap((node) => {
    const missing = missingTexts(node)
    return missing.length === 0 ? [] : [run.warning('W102', node.nodeId, `${node.nodeId} 没有${missing.join('和')}`, '中文名写在声明的 label，说明写在 description；模型靠这两样认出它')]
  })
}

function unguardedObjects(run: OntologyCheckRun): OntologyIssue[] {
  const issues: OntologyIssue[] = []
  for (const asset of run.registry.assets('object')) {
    const declaration = asset.declaration
    if (declaration.kind !== 'object' || declaration.public || declaration.internal || run.registry.guardRulesOn(asset).length > 0) continue
    issues.push(run.warning(
      'W103', asset.assetId,
      `对象 ${asset.assetId} 没有交代谁能读：没有守卫规则，也没写 public: true 或 internal: true，现在谁都能读`,
      '三选一：写一条 ontologyRule({ on: 这个对象, guard: true, … }) 管谁能读和办；谁都能读就在 ontologyObject 上写 public: true；不让模型看到就写 internal: true',
    ))
  }
  return issues
}

/** The fields without a description; a nested one is written `outer.inner`. */
function undescribedFieldNames(fields: readonly JsonValue[], prefix = ''): string[] {
  return fields.filter(isFieldDetail).flatMap((field) => {
    const name = `${prefix}${String(field['name'])}`
    const nested = Array.isArray(field['fields']) ? field['fields'] : []
    return [...field['description'] === '' || field['description'] === undefined ? [name] : [], ...undescribedFieldNames(nested, `${name}.`)]
  })
}

function undescribedInputFields(run: OntologyCheckRun): OntologyIssue[] {
  return run.graph.nodesOf(FACT_FUNCTION_KINDS).flatMap((node) => {
    const undescribed = undescribedFieldNames(ontologyNodeInputs(node))
    return undescribed.length === 0 ? [] : [run.warning(
      'W104', node.nodeId,
      `${node.nodeId} 的输入 ${undescribed.join('、')} 没有说明`,
      '字段写 z.string().describe(…)；目录靠这句说明告诉模型这个输入填什么',
    )]
  })
}

function callsOutsideOntology(run: OntologyCheckRun): OntologyIssue[] {
  const issues: OntologyIssue[] = []
  const { codeGraph } = run.graph
  for (const node of run.graph.nodesOf(['rule', 'calculation'])) {
    if (node.codeNodeId === '') continue
    const reached = reachedCodeIds(codeGraph, node.codeNodeId)
    const outside = new Set(codeGraph.unresolvedReferences
      .filter(reference => reference.isExternal && reference.kind === 'calls' && reached.has(reference.sourceId)
        && !TRUSTED_OUTSIDE_PACKAGES.has(packageOf(reference.importTarget))
        // A name E007 already reports as a networking module gets no second report.
        && networkModuleOf(reference.importTarget) === undefined)
      .map(reference => reference.importTarget))
    for (const target of [...outside].sort()) {
      issues.push(run.warning(
        'W105', node.nodeId,
        `${node.nodeId} 调用了 ${target}，这个调用在本体目录外，校验看不到它里面做什么`,
        '把这段代码搬进本体目录；搬不了就自己确认它不联网、不读写文件、不碰数据源和业务接口',
      ))
    }
  }
  return issues
}

const ONTOLOGY_CHECKS: readonly ((run: OntologyCheckRun) => OntologyIssue[])[] = [
  duplicateIds,
  unregisteredLinkTargets,
  missingDataSources,
  unboundFacts,
  conflictingInputs,
  dependencyCycles,
  requiredRules,
  impureCode,
  submitFunctions,
  assetsWithoutCode,
  businessDictionariesOutOfBounds,
  reservedFactNames,
  untestedRules,
  undescribedAssets,
  unguardedObjects,
  undescribedInputFields,
  callsOutsideOntology,
]

/**
 * Run every check; the findings come in the order of the checks.
 * @param registry - the registry of the compilation.
 * @param graph - the graph built from it.
 * @returns the findings.
 */
export function checkOntology(registry: OntologyRegistry, graph: OntologyGraph): OntologyIssue[] {
  const run = new OntologyCheckRun(registry, graph)
  return ONTOLOGY_CHECKS.flatMap(check => check(run))
}
