/**
 * Turns the imports and references every file was extracted into edges. A
 * reference that resolves to no node goes to the unresolved list; a target is
 * never guessed. Names the language itself provides (`Math`, `Promise`) are
 * on neither side, except the ones that reach the network.
 * @module @lyteboat/ontology/code-graph/ts-reference-resolution
 */

import ts from 'typescript'
import { isTsNameChain, lookupTsName, moduleScopeOfTsScope, receiverOfTsNameChain, thisTargetOfTsScope, tsSourceTextOf, unwrapTsExpression } from './ts-code-extraction.ts'
import type { TsModuleExtraction, TsNameBinding, TsPendingImport, TsPendingReference, TsScopeRecord, TsValueHints } from './ts-code-extraction.ts'
import type { TsCodeEdge, TsCodeEdgeKind, TsCodeNode, TsCodeNodeKind, TsCodeUnresolvedReference } from './ts-code-graph.ts'

/** The module specifier an unresolved reference to a global carries: `globalThis#fetch`. */
export const TS_CODE_GLOBAL_SPECIFIER = 'globalThis'

/** Globals that reach the network. A use of one is reported as an external reference, so a check can see it. */
export const TS_CODE_NETWORK_GLOBALS: readonly string[] = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource']

const MODULE_SCOPE_NAMES: readonly string[] = ['undefined', 'require', 'module', 'exports', '__dirname', '__filename', 'arguments']
const GLOBAL_NAMES: ReadonlySet<string> = new Set([...Object.getOwnPropertyNames(globalThis), ...MODULE_SCOPE_NAMES].filter(name => !TS_CODE_NETWORK_GLOBALS.includes(name)))
const REFERENCEABLE_KINDS: readonly TsCodeNodeKind[] = ['class', 'function', 'method', 'variable']
const CONSTRUCTOR_NAME = 'constructor'
const PROMISE_TYPE_NAME = 'Promise'

/**
 * What an expression resolves to. `name` is a node's id, an instance's class
 * key, or an external name as `specifier#name` with further segments after dots.
 */
interface TsEntity {
  kind: 'node' | 'instance' | 'external' | 'global' | 'unknown'
  name: string
}

const UNKNOWN: TsEntity = { kind: 'unknown', name: '' }
const GLOBAL: TsEntity = { kind: 'global', name: '' }

function isNullish(node: ts.Node): boolean {
  if (ts.isLiteralTypeNode(node)) return node.literal.kind === ts.SyntaxKind.NullKeyword
  return node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isIdentifier(node) && node.text === 'undefined')
}

/**
 * Resolve every import, call, reference, inheritance, and declaring call.
 * @param extractions - the extracted files, by module name.
 * @returns the edges and the references that resolved to no node.
 */
export function resolveTsReferences(extractions: ReadonlyMap<string, TsModuleExtraction>): { edges: TsCodeEdge[], unresolvedReferences: TsCodeUnresolvedReference[] } {
  const resolver = new TsReferenceResolver(extractions)
  resolver.resolve()
  return { edges: resolver.edges, unresolvedReferences: resolver.unresolvedReferences }
}

class TsReferenceResolver {
  readonly edges: TsCodeEdge[] = []
  readonly unresolvedReferences: TsCodeUnresolvedReference[] = []
  private readonly nodes = new Map<string, TsCodeNode>()
  private readonly classScopes = new Map<string, TsScopeRecord>()
  private readonly variableScopes = new Map<string, TsScopeRecord>()
  private readonly returnAnnotations = new Map<string, [ts.TypeNode, TsScopeRecord]>()
  private readonly classOrders = new Map<string, string[]>()
  private readonly exportsInProgress = new Set<string>()
  private readonly hintsInProgress = new Set<TsValueHints>()

  constructor(private readonly modules: ReadonlyMap<string, TsModuleExtraction>) {
    for (const extraction of modules.values()) {
      for (const [nodeId, node] of extraction.nodes) this.nodes.set(nodeId, node)
      for (const [classKey, scope] of extraction.classScopes) this.classScopes.set(classKey, scope)
      for (const [nodeId, scope] of extraction.variableScopes) this.variableScopes.set(nodeId, scope)
      for (const [nodeId, annotation] of extraction.returnAnnotations) this.returnAnnotations.set(nodeId, annotation)
    }
  }

  resolve(): void {
    for (const extraction of this.modules.values()) {
      for (const pendingImport of extraction.imports) this.resolveImport(pendingImport)
      for (const reference of extraction.references) this.resolveReference(reference)
    }
  }

  // ---- imports ----

  private resolveImport(pending: TsPendingImport): void {
    const isScanned = this.modules.has(pending.moduleName)
    const isWholeModule = pending.importedName === '' || pending.importedName === '*'
    if (isScanned && pending.moduleName !== pending.sourceId) this.addEdge(pending.sourceId, pending.moduleName, 'imports', pending.line)
    if (isWholeModule) {
      if (!isScanned) this.addUnresolvedImport(pending, `${pending.specifier}#*`)
      return
    }
    const entity = this.importedEntity(pending)
    if (entity.kind === 'node') this.addEdge(pending.sourceId, entity.name, 'imports', pending.line)
    else this.addUnresolvedImport(pending, entity.kind === 'external' ? entity.name : '')
  }

  private addUnresolvedImport(pending: TsPendingImport, externalName: string): void {
    this.unresolvedReferences.push({
      sourceId: pending.sourceId,
      name: `${pending.specifier}#${pending.importedName === '' ? '*' : pending.importedName}`,
      kind: 'imports',
      line: pending.line,
      isExternal: externalName !== '',
      importTarget: externalName,
    })
  }

  // ---- references ----

  private resolveReference(reference: TsPendingReference): void {
    if (reference.kind === 'value' || reference.kind === 'receiver') {
      this.resolveValueReference(reference)
      return
    }
    if (reference.expression.kind === ts.SyntaxKind.SuperKeyword) {
      const baseConstructor = this.superMember(CONSTRUCTOR_NAME, reference.scope)
      if (baseConstructor.kind === 'node') this.addEdge(reference.sourceId, baseConstructor.name, 'calls', reference.line)
      return
    }
    const entity = this.resolveNode(reference.expression, reference.scope)
    if (entity.kind === 'global') return
    let edgeKind: TsCodeEdgeKind = reference.kind === 'base' ? 'extends' : reference.kind === 'declares' ? 'declares' : 'calls'
    let targetId = reference.kind === 'base' ? (this.isClass(entity) ? entity.name : '') : this.referenceableNodeId(entity)
    if (reference.kind === 'call' && this.isClass(entity)) edgeKind = 'instantiates'
    // An instance is no function: calling one resolves to nothing.
    if (reference.kind === 'call' && entity.kind === 'instance') targetId = ''
    if (targetId !== '') {
      this.addEdge(reference.sourceId, targetId, edgeKind, reference.line)
      return
    }
    this.unresolvedReferences.push({
      sourceId: reference.sourceId,
      name: tsSourceTextOf(reference.expression, reference.sourceFile),
      kind: edgeKind,
      line: reference.line,
      isExternal: entity.kind === 'external',
      importTarget: entity.kind === 'external' ? entity.name : '',
    })
  }

  private referenceableNodeId(entity: TsEntity): string {
    if (entity.kind !== 'node') return ''
    const node = this.nodes.get(entity.name)
    return node !== undefined && REFERENCEABLE_KINDS.includes(node.kind) ? entity.name : ''
  }

  /**
   * A name chain read as a value reads every segment that resolves to a node:
   * `THEME.accent` reads the variable `THEME` and its class's `accent`.
   */
  private resolveValueReference(reference: TsPendingReference): void {
    let expression: ts.Node | undefined = reference.expression
    while (expression !== undefined && !this.isLocalName(expression, reference.scope)) {
      const entity = this.resolveNode(expression, reference.scope)
      const targetId = this.referenceableNodeId(entity)
      if (targetId !== '' && targetId !== reference.sourceId) {
        this.addEdge(reference.sourceId, targetId, 'references', reference.line)
      } else if (entity.kind === 'external') {
        this.addExternalValueReference(reference, expression, entity.name)
        return
      }
      expression = receiverOfTsNameChain(expression)
    }
  }

  private addExternalValueReference(reference: TsPendingReference, expression: ts.Node, externalName: string): void {
    // A call on an external receiver is already recorded as external; its receiver is not recorded again.
    if (reference.kind === 'receiver') return
    this.unresolvedReferences.push({
      sourceId: reference.sourceId,
      name: tsSourceTextOf(expression, reference.sourceFile),
      kind: 'references',
      line: reference.line,
      isExternal: true,
      importTarget: externalName,
    })
  }

  /** Parameters and local variables are no graph symbols: no reference is recorded even when their class is known. */
  private isLocalName(expression: ts.Node, scope: TsScopeRecord): boolean {
    return ts.isIdentifier(expression) && lookupTsName(expression.text, scope)?.binding.kind === 'local'
  }

  // ---- expressions to entities ----

  private resolveNode(node: ts.Node, scope: TsScopeRecord): TsEntity {
    if (ts.isIdentifier(node)) return this.resolveName(node.text, scope)
    if (node.kind === ts.SyntaxKind.ThisKeyword) return this.thisEntity(scope)
    if (ts.isQualifiedName(node)) return this.attributeOf(this.resolveNode(node.left, scope), node.right.text)
    if (ts.isPropertyAccessExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.SuperKeyword) return this.superMember(node.name.text, scope)
      return this.attributeOf(this.resolveNode(node.expression, scope), node.name.text)
    }
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) return this.resolveNode(node.expression, scope)
    if (ts.isAsExpression(node)) {
      const classKey = this.classOfAnnotation(node.type, scope)
      return classKey === '' ? this.resolveNode(node.expression, scope) : { kind: 'instance', name: classKey }
    }
    if (ts.isAwaitExpression(node)) {
      const awaited = unwrapTsExpression(node.expression)
      return ts.isCallExpression(awaited) ? this.callResult(awaited, scope, true) : UNKNOWN
    }
    if (ts.isCallExpression(node)) return this.callResult(node, scope, false)
    if (ts.isNewExpression(node)) {
      const constructed = this.resolveNode(node.expression, scope)
      return this.isClass(constructed) ? { kind: 'instance', name: constructed.name } : UNKNOWN
    }
    if (ts.isConditionalExpression(node)) return this.sharedInstance([node.whenTrue, node.whenFalse], scope)
    const isFallback = ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.BarBarToken || node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
    return isFallback ? this.sharedInstance([node.left, node.right], scope) : UNKNOWN
  }

  /** `a ?? new B()`, `c ? x : y`: an instance only when every branch is one of the same class; `null` and `undefined` branches do not count. */
  private sharedInstance(branches: ts.Expression[], scope: TsScopeRecord): TsEntity {
    const entities = branches.filter(branch => !isNullish(branch)).map(branch => this.resolveNode(branch, scope))
    const first = entities[0]
    if (first === undefined || first.kind !== 'instance') return UNKNOWN
    return entities.every(entity => entity.kind === 'instance' && entity.name === first.name) ? first : UNKNOWN
  }

  /** The instance a call returns: the class its callee's return annotation names. `Promise<T>` is T once awaited. */
  private callResult(call: ts.CallExpression, scope: TsScopeRecord, isAwaited: boolean): TsEntity {
    const callee = this.resolveNode(call.expression, scope)
    const annotation = callee.kind === 'node' ? this.returnAnnotations.get(callee.name) : undefined
    if (annotation === undefined) return UNKNOWN
    const [type, annotationScope] = annotation
    const isPromise = ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) && type.typeName.text === PROMISE_TYPE_NAME
    const promised = isPromise ? type.typeArguments?.[0] : undefined
    if (isPromise && (!isAwaited || promised === undefined)) return UNKNOWN
    const classKey = this.classOfAnnotation(promised ?? type, annotationScope)
    return classKey === '' ? UNKNOWN : { kind: 'instance', name: classKey }
  }

  private resolveName(name: string, scope: TsScopeRecord): TsEntity {
    const found = lookupTsName(name, scope)
    if (found === undefined) {
      if (TS_CODE_NETWORK_GLOBALS.includes(name)) return { kind: 'external', name: `${TS_CODE_GLOBAL_SPECIFIER}#${name}` }
      return GLOBAL_NAMES.has(name) ? GLOBAL : UNKNOWN
    }
    if (found.binding.kind !== 'local') return this.bindingEntity(found.binding, moduleScopeOfTsScope(found.owner))
    const classKey = this.classOfHints(found.owner.hints.get(name))
    return classKey === '' ? UNKNOWN : { kind: 'instance', name: classKey }
  }

  private thisEntity(scope: TsScopeRecord): TsEntity {
    const thisTarget = thisTargetOfTsScope(scope)
    if (thisTarget.kind !== 'class') return UNKNOWN
    if (!thisTarget.isStatic) return { kind: 'instance', name: thisTarget.classKey }
    return this.nodes.get(thisTarget.classKey)?.kind === 'class' ? { kind: 'node', name: thisTarget.classKey } : UNKNOWN
  }

  private bindingEntity(binding: TsNameBinding, moduleScope: TsScopeRecord): TsEntity {
    if (binding.kind === 'definition') return { kind: 'node', name: binding.nodeId }
    if (binding.kind === 'import') return this.importedEntity(binding)
    if (binding.kind === 'local') return UNKNOWN
    const aliased = moduleScope.bindings.get(binding.localName)
    return aliased === undefined || aliased.kind === 'alias' ? UNKNOWN : this.bindingEntity(aliased, moduleScope)
  }

  private importedEntity(imported: { moduleName: string, specifier: string, importedName: string }): TsEntity {
    if (!this.modules.has(imported.moduleName)) return { kind: 'external', name: `${imported.specifier}#${imported.importedName}` }
    return imported.importedName === '*' ? { kind: 'node', name: imported.moduleName } : this.moduleExport(imported.moduleName, imported.importedName)
  }

  /** A module's exported name: its own export first, then what its `export * from` targets export. */
  private moduleExport(moduleName: string, name: string): TsEntity {
    const scope = this.modules.get(moduleName)?.scope
    const progressKey = JSON.stringify([moduleName, name])
    if (scope === undefined || this.exportsInProgress.has(progressKey)) return UNKNOWN
    this.exportsInProgress.add(progressKey)
    const binding = scope.exports.get(name)
    const entity = binding === undefined ? this.starExported(scope, name) : this.bindingEntity(binding, scope)
    this.exportsInProgress.delete(progressKey)
    return entity
  }

  private starExported(moduleScope: TsScopeRecord, name: string): TsEntity {
    // `export *` never passes a default export on.
    if (name === 'default') return UNKNOWN
    let external: TsEntity | undefined
    for (const target of moduleScope.starExports) {
      if (!this.modules.has(target.moduleName)) {
        external ??= { kind: 'external', name: `${target.specifier}#${name}` }
        continue
      }
      const entity = this.moduleExport(target.moduleName, name)
      if (entity.kind !== 'unknown') return entity
    }
    return external ?? UNKNOWN
  }

  private attributeOf(entity: TsEntity, attribute: string): TsEntity {
    if (entity.kind === 'external') return { kind: 'external', name: entity.name.endsWith('#*') ? `${entity.name.slice(0, -1)}${attribute}` : `${entity.name}.${attribute}` }
    if (entity.kind === 'instance') return this.instanceAttribute(entity.name, attribute)
    if (entity.kind === 'global') return GLOBAL
    const node = entity.kind === 'node' ? this.nodes.get(entity.name) : undefined
    if (node === undefined) return UNKNOWN
    if (node.kind === 'module') return this.moduleExport(node.nodeId, attribute)
    if (node.kind === 'class') return this.classMember(node.nodeId, attribute) ?? UNKNOWN
    if (node.kind !== 'variable') return UNKNOWN
    const classKey = this.classOfHints(this.variableScopes.get(node.nodeId)?.hints.get(node.name))
    return classKey === '' ? UNKNOWN : this.instanceAttribute(classKey, attribute)
  }

  // ---- classes and instances ----

  private isClass(entity: TsEntity): boolean {
    return entity.kind === 'node' && this.classScopes.has(entity.name)
  }

  /** A class and its scanned ancestors, nearest first. A cycle of `extends` ends where it closes. */
  private classOrder(classKey: string): string[] {
    const cached = this.classOrders.get(classKey)
    if (cached !== undefined) return cached
    const order = [classKey]
    this.classOrders.set(classKey, order)
    const scope = this.classScopes.get(classKey)
    if (scope?.baseExpression === undefined) return order
    const base = this.resolveNode(scope.baseExpression, scope.parent ?? scope)
    if (this.isClass(base)) order.push(...this.classOrder(base.name).filter(ancestor => !order.includes(ancestor)))
    return order
  }

  private classMember(classKey: string, name: string, skipOwn = false): TsEntity | undefined {
    for (const ownerKey of this.classOrder(classKey).slice(skipOwn ? 1 : 0)) {
      const binding = this.classScopes.get(ownerKey)?.bindings.get(name)
      if (binding?.kind === 'definition') return { kind: 'node', name: binding.nodeId }
    }
    return undefined
  }

  private instanceAttribute(classKey: string, name: string): TsEntity {
    const member = this.classMember(classKey, name)
    if (member !== undefined) return member
    for (const ownerKey of this.classOrder(classKey)) {
      const hints = this.classScopes.get(ownerKey)?.attributeHints.get(name)
      if (hints === undefined) continue
      const attributeClassKey = this.classOfHints(hints)
      return attributeClassKey === '' ? UNKNOWN : { kind: 'instance', name: attributeClassKey }
    }
    return UNKNOWN
  }

  private superMember(name: string, scope: TsScopeRecord): TsEntity {
    const thisTarget = thisTargetOfTsScope(scope)
    return thisTarget.kind === 'class' ? this.classMember(thisTarget.classKey, name, true) ?? UNKNOWN : UNKNOWN
  }

  /** The one class the hints agree on: annotations win; without any, every assigned value must be an instance of the same class. */
  private classOfHints(hints: TsValueHints | undefined): string {
    if (hints === undefined || this.hintsInProgress.has(hints)) return ''
    if (hints.annotations.length === 0 && hints.opaque) return ''
    this.hintsInProgress.add(hints)
    const classKeys = hints.annotations.length > 0
      ? hints.annotations.map(([type, scope]) => this.classOfAnnotation(type, scope))
      : hints.values.map(([expression, scope]) => this.instanceClass(expression, scope))
    this.hintsInProgress.delete(hints)
    const first = classKeys[0]
    return first !== undefined && classKeys.every(classKey => classKey === first) ? first : ''
  }

  private instanceClass(expression: ts.Expression, scope: TsScopeRecord): string {
    const entity = this.resolveNode(expression, scope)
    return entity.kind === 'instance' ? entity.name : ''
  }

  private classOfAnnotation(type: ts.TypeNode, scope: TsScopeRecord): string {
    if (ts.isParenthesizedTypeNode(type)) return this.classOfAnnotation(type.type, scope)
    if (ts.isUnionTypeNode(type)) {
      const members = type.types.filter(member => !isNullish(member))
      const only = members[0]
      return only !== undefined && members.length === 1 ? this.classOfAnnotation(only, scope) : ''
    }
    if (!ts.isTypeReferenceNode(type) || !isTsNameChain(type.typeName)) return ''
    const entity = this.resolveNode(type.typeName, scope)
    return this.isClass(entity) ? entity.name : ''
  }

  // ---- bookkeeping ----

  private addEdge(sourceId: string, targetId: string, kind: TsCodeEdgeKind, line: number): void {
    this.edges.push({ sourceId, targetId, kind, line })
  }
}
