/**
 * What one parsed TypeScript file contributes to a code graph: its nodes, its
 * `contains` edges, its scopes with their name bindings and type hints, and
 * the imports and references that wait until every file is extracted. Only
 * the syntax tree is read; nothing is type-checked.
 * @module @lyteboat/ontology/code-graph/ts-code-extraction
 */

import ts from 'typescript'
import type { TsCodeEdge, TsCodeNode, TsCodeNodeKind } from './ts-code-graph.ts'
import type { TsModuleFile } from './ts-module-naming.ts'

const SIGNATURE_VALUE_LIMIT = 120
const TEST_CALL_NAMES: readonly string[] = ['test', 'it']
const TEST_GROUP_CALL_NAMES: readonly string[] = ['describe', 'suite']
const MODULE_DOC_TAGS: readonly string[] = ['module', 'packageDocumentation', 'file', 'fileoverview']
const DEFAULT_EXPORT_NAME = 'default'

/** The kinds of a scope. Arrow functions, function expressions, and blocks are function scopes. */
export type TsScopeKind = 'module' | 'class' | 'function'

/**
 * What a name is bound to. `definition`: a node. `import`: a name of another
 * module, `moduleName` empty when the specifier names no scanned file;
 * `importedName` is `*` for the whole module. `alias`: another name of the
 * same module (`export { a as b }`). `local`: a parameter or a local variable.
 */
export type TsNameBinding =
  | { kind: 'definition', nodeId: string }
  | { kind: 'import', moduleName: string, specifier: string, importedName: string }
  | { kind: 'alias', localName: string }
  | { kind: 'local' }

/** The clues to which class a name holds an instance of: type annotations, assigned values, and whether a binding tells nothing. */
export interface TsValueHints {
  annotations: [ts.TypeNode, TsScopeRecord][]
  values: [ts.Expression, TsScopeRecord][]
  opaque: boolean
}

/** What `this` is in a scope: an instance of a class (the class itself when static), or nothing the graph knows. */
export type TsThisTarget = { kind: 'opaque' } | { kind: 'class', classKey: string, isStatic: boolean }

/** A scope: its name bindings and type hints. `thisTarget` is `undefined` where `this` is the enclosing scope's. */
export interface TsScopeRecord {
  nodeId: string
  kind: TsScopeKind
  parent: TsScopeRecord | undefined
  bindings: Map<string, TsNameBinding>
  hints: Map<string, TsValueHints>
  /** A module's exported names. */
  exports: Map<string, TsNameBinding>
  /** A module's `export * from` targets, in source order. */
  starExports: { moduleName: string, specifier: string }[]
  /** A class's `extends` expression. */
  baseExpression: ts.Expression | undefined
  /** A class's instance attributes that are no member node: `this.x = …` and constructor parameter properties. */
  attributeHints: Map<string, TsValueHints>
  thisTarget: TsThisTarget | undefined
  /** The enclosing `describe` titles, each followed by ` > `. */
  testTitlePrefix: string
}

/** Where a pending reference stands. `declares`: the call a variable is initialized with, or a decorator. */
export type TsPendingReferenceKind = 'call' | 'value' | 'receiver' | 'declares' | 'base'

/** A reference resolved once every file is extracted. */
export interface TsPendingReference {
  kind: TsPendingReferenceKind
  sourceId: string
  expression: ts.Node
  scope: TsScopeRecord
  line: number
  sourceFile: ts.SourceFile
}

/** An import resolved once every file is extracted. `importedName`: empty for the module alone, `*` for `export * from`. */
export interface TsPendingImport {
  sourceId: string
  moduleName: string
  specifier: string
  importedName: string
  line: number
}

/** What one file was extracted into. `classScopes` is keyed by class key: a class's node id, or `owner#class…` for a class expression. */
export interface TsModuleExtraction {
  moduleFile: TsModuleFile
  scope: TsScopeRecord
  nodes: Map<string, TsCodeNode>
  containsEdges: Map<string, TsCodeEdge>
  references: TsPendingReference[]
  imports: TsPendingImport[]
  classScopes: Map<string, TsScopeRecord>
  variableScopes: Map<string, TsScopeRecord>
  returnAnnotations: Map<string, [ts.TypeNode, TsScopeRecord]>
}

type TsFunctionExpression = ts.ArrowFunction | ts.FunctionExpression
type TsClassMethod = ts.ConstructorDeclaration | ts.MethodDeclaration | ts.AccessorDeclaration

interface TsClassMemberContext {
  classScope: TsScopeRecord
  classKey: string
  ownerId: string
  membersAreNodes: boolean
}

interface TsDeclaredNode {
  nodeId: string
  kind: TsCodeNodeKind
  name: string
  declaration: ts.Node
  containerId: string
  signature?: string
  isAsync?: boolean
  isTest?: boolean
  assignedCallName?: string
}

function createTsScope(nodeId: string, kind: TsScopeKind, parent: TsScopeRecord | undefined): TsScopeRecord {
  return {
    nodeId,
    kind,
    parent,
    bindings: new Map(),
    hints: new Map(),
    exports: new Map(),
    starExports: [],
    baseExpression: undefined,
    attributeHints: new Map(),
    thisTarget: undefined,
    testTitlePrefix: parent?.testTitlePrefix ?? '',
  }
}

/**
 * Find a name's binding from the inside out. A class's members are never in
 * lexical scope, so class scopes are passed over.
 * @param name - the name.
 * @param scope - where the name is read.
 * @returns the binding and the scope that holds it, or `undefined`.
 */
export function lookupTsName(name: string, scope: TsScopeRecord): { binding: TsNameBinding, owner: TsScopeRecord } | undefined {
  for (let cursor: TsScopeRecord | undefined = scope; cursor !== undefined; cursor = cursor.parent) {
    const binding = cursor.kind === 'class' ? undefined : cursor.bindings.get(name)
    if (binding !== undefined) return { binding, owner: cursor }
  }
  return undefined
}

/**
 * @param scope - a scope.
 * @returns what `this` is there: the nearest enclosing scope's that sets one.
 */
export function thisTargetOfTsScope(scope: TsScopeRecord): TsThisTarget {
  for (let cursor: TsScopeRecord | undefined = scope; cursor !== undefined; cursor = cursor.parent) {
    if (cursor.thisTarget !== undefined) return cursor.thisTarget
  }
  return { kind: 'opaque' }
}

/**
 * @param scope - a scope.
 * @returns the module scope it is in.
 */
export function moduleScopeOfTsScope(scope: TsScopeRecord): TsScopeRecord {
  let cursor = scope
  while (cursor.parent !== undefined) cursor = cursor.parent
  return cursor
}

/**
 * @param expression - an expression.
 * @returns the expression inside its parentheses and non-null assertions.
 */
export function unwrapTsExpression(expression: ts.Expression): ts.Expression {
  let current = expression
  while (ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current)) current = current.expression
  return current
}

/**
 * @param node - a name chain.
 * @returns the chain without its last segment (`a.b` of `a.b.c`), or `undefined` for a single name.
 */
export function receiverOfTsNameChain(node: ts.Node): ts.Node | undefined {
  if (ts.isPropertyAccessExpression(node)) return unwrapTsExpression(node.expression)
  return ts.isQualifiedName(node) ? node.left : undefined
}

/**
 * @param node - a syntax node.
 * @returns whether it is a plain chain of names: `a`, `this`, `a.b.c`, or a qualified type name.
 */
export function isTsNameChain(node: ts.Node): boolean {
  let current = node
  for (;;) {
    const receiver = receiverOfTsNameChain(current)
    if (receiver === undefined) return ts.isIdentifier(current) || current.kind === ts.SyntaxKind.ThisKeyword
    current = receiver
  }
}

/**
 * @param node - a syntax node.
 * @param sourceFile - its file.
 * @returns its source text, whitespace collapsed to single spaces.
 */
export function tsSourceTextOf(node: ts.Node, sourceFile: ts.SourceFile): string {
  return node.getText(sourceFile).trim().replace(/\s+/g, ' ')
}

function isOnLiteral(callee: ts.Expression): boolean {
  let current = unwrapTsExpression(callee)
  while (ts.isPropertyAccessExpression(current)) current = unwrapTsExpression(current.expression)
  return ts.isStringLiteralLike(current) || ts.isTemplateExpression(current) || ts.isNumericLiteral(current)
    || ts.isArrayLiteralExpression(current) || ts.isObjectLiteralExpression(current) || ts.isRegularExpressionLiteral(current)
}

function functionExpressionOf(expression: ts.Expression | undefined): TsFunctionExpression | undefined {
  if (expression === undefined) return undefined
  const unwrapped = unwrapTsExpression(expression)
  return ts.isArrowFunction(unwrapped) || ts.isFunctionExpression(unwrapped) ? unwrapped : undefined
}

function memberNameOf(name: ts.PropertyName | undefined): string | undefined {
  if (name === undefined || ts.isComputedPropertyName(name)) return undefined
  return name.text
}

function testCallRootNameOf(callee: ts.Expression): string | undefined {
  let current = callee
  while (ts.isCallExpression(current) || ts.isPropertyAccessExpression(current)) current = current.expression
  return ts.isIdentifier(current) ? current.text : undefined
}

function hasModifier(node: ts.Declaration, flag: ts.ModifierFlags): boolean {
  return (ts.getCombinedModifierFlags(node) & flag) !== 0
}

/**
 * Extract a parsed file into nodes, scopes, and pending references.
 * @param moduleFile - the file and its module name.
 * @param sourceFile - the file, parsed with parent pointers.
 * @param moduleNameOfSpecifier - the scanned module an import specifier of this file names, or `''`.
 * @returns the extraction.
 */
export function extractTsModule(moduleFile: TsModuleFile, sourceFile: ts.SourceFile, moduleNameOfSpecifier: (specifier: string) => string): TsModuleExtraction {
  return new TsModuleExtractor(moduleFile, sourceFile, moduleNameOfSpecifier).extract()
}

class TsModuleExtractor {
  private readonly extraction: TsModuleExtraction
  private readonly moduleId: string
  private readonly moduleDoc: ts.CommentRange | undefined
  private readonly variableOwnerIds = new Set<string>()

  constructor(moduleFile: TsModuleFile, private readonly sourceFile: ts.SourceFile, private readonly moduleNameOfSpecifier: (specifier: string) => string) {
    this.moduleId = moduleFile.moduleName
    const scope = createTsScope(this.moduleId, 'module', undefined)
    scope.thisTarget = { kind: 'opaque' }
    this.extraction = { moduleFile, scope, nodes: new Map(), containsEdges: new Map(), references: [], imports: [], classScopes: new Map(), variableScopes: new Map(), returnAnnotations: new Map() }
    this.moduleDoc = this.findModuleDoc()
  }

  extract(): TsModuleExtraction {
    const lastLine = this.sourceFile.getLineAndCharacterOfPosition(this.sourceFile.end).line + 1
    this.extraction.nodes.set(this.moduleId, {
      nodeId: this.moduleId,
      kind: 'module',
      name: this.moduleId.slice(this.moduleId.lastIndexOf('.') + 1),
      qualifiedName: this.moduleId,
      filePath: this.extraction.moduleFile.filePath,
      startLine: 1,
      endLine: lastLine,
      docstring: this.moduleDocstring(),
      signature: '',
      isAsync: false,
      isTest: false,
      assignedCallName: '',
      importTarget: '',
    })
    for (const statement of this.sourceFile.statements) this.visit(statement, this.extraction.scope, this.moduleId)
    return this.extraction
  }

  // ---- traversal ----

  private visit(node: ts.Node, scope: TsScopeRecord, ownerId: string): void {
    if (ts.isTypeNode(node)) {
      this.visitType(node, scope, ownerId)
      return
    }
    if (this.visitDeclaration(node, scope, ownerId) || this.visitScopedStatement(node, scope, ownerId) || this.visitExpression(node, scope, ownerId)) return
    ts.forEachChild(node, child => this.visit(child, scope, ownerId))
  }

  private visitDeclaration(node: ts.Node, scope: TsScopeRecord, ownerId: string): boolean {
    if (ts.isFunctionDeclaration(node)) this.extractFunctionDeclaration(node, scope)
    else if (ts.isClassDeclaration(node)) this.extractClassDeclaration(node, scope)
    else if (ts.isInterfaceDeclaration(node)) this.extractInterface(node, scope)
    else if (ts.isTypeAliasDeclaration(node)) this.extractTypeAlias(node, scope)
    else if (ts.isEnumDeclaration(node)) this.extractEnum(node, scope)
    else if (ts.isImportDeclaration(node)) this.extractImport(node, scope)
    else if (ts.isExportDeclaration(node)) this.extractExportDeclaration(node, scope)
    else if (ts.isExportAssignment(node)) this.extractExportAssignment(node, scope)
    else if (ts.isVariableStatement(node)) this.extractVariableStatement(node, scope, ownerId)
    else if (ts.isModuleDeclaration(node)) this.visitOptional(node.body, scope, ownerId)
    else if (ts.isLabeledStatement(node)) this.visit(node.statement, scope, ownerId)
    else return ts.isImportEqualsDeclaration(node) || ts.isBreakOrContinueStatement(node)
    return true
  }

  private visitScopedStatement(node: ts.Node, scope: TsScopeRecord, ownerId: string): boolean {
    if (ts.isBlock(node) || ts.isCaseBlock(node)) {
      const blockScope = createTsScope(scope.nodeId, 'function', scope)
      ts.forEachChild(node, child => this.visit(child, blockScope, ownerId))
      return true
    }
    if (ts.isCatchClause(node)) {
      const catchScope = createTsScope(scope.nodeId, 'function', scope)
      if (node.variableDeclaration !== undefined) this.bindPattern(node.variableDeclaration.name, catchScope, ownerId)
      this.visit(node.block, catchScope, ownerId)
      return true
    }
    if (!ts.isForStatement(node) && !ts.isForInStatement(node) && !ts.isForOfStatement(node)) return false
    const loopScope = createTsScope(scope.nodeId, 'function', scope)
    const { initializer } = node
    // `for (const x of xs)` binds an element of `xs`, not `xs`: the name tells nothing about its class.
    if (initializer !== undefined && ts.isVariableDeclarationList(initializer)) this.bindLocalDeclarations(initializer, loopScope, ownerId, !ts.isForStatement(node))
    ts.forEachChild(node, child => {
      if (child !== initializer || !ts.isVariableDeclarationList(child)) this.visit(child, loopScope, ownerId)
    })
    return true
  }

  private visitExpression(node: ts.Node, scope: TsScopeRecord, ownerId: string): boolean {
    if (ts.isIdentifier(node)) {
      this.addReference('value', ownerId, node, scope)
    } else if (ts.isPropertyAccessExpression(node)) {
      if (isTsNameChain(node)) this.addReference('value', ownerId, node, scope)
      else this.visit(node.expression, scope, ownerId)
    } else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      this.visitCall(node, scope, ownerId, 'call')
    } else if (ts.isTaggedTemplateExpression(node)) {
      this.visitCallee(node.tag, scope, ownerId, 'call', this.lineOf(node))
      this.visit(node.template, scope, ownerId)
    } else if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      this.visitAnonymousFunction(node, scope, ownerId)
    } else if (ts.isClassExpression(node)) {
      this.visitClassExpression(node, scope, ownerId)
    } else if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) this.visitObjectLiteralProperty(property, scope, ownerId)
    } else if (ts.isVariableDeclarationList(node)) {
      this.bindLocalDeclarations(node, scope, ownerId, false)
    } else if (ts.isBinaryExpression(node)) {
      this.recordThisAttributeHint(node, scope)
      return false
    } else {
      return ts.isPrivateIdentifier(node) || ts.isMetaProperty(node) || node.kind === ts.SyntaxKind.ThisKeyword || node.kind === ts.SyntaxKind.SuperKeyword
    }
    return true
  }

  private visitOptional(node: ts.Node | undefined, scope: TsScopeRecord, ownerId: string): void {
    if (node !== undefined) this.visit(node, scope, ownerId)
  }

  private visitObjectLiteralProperty(property: ts.ObjectLiteralElementLike, scope: TsScopeRecord, ownerId: string): void {
    if (ts.isShorthandPropertyAssignment(property)) {
      this.addReference('value', ownerId, property.name, scope)
      return
    }
    if (ts.isSpreadAssignment(property)) {
      this.visit(property.expression, scope, ownerId)
      return
    }
    if (ts.isComputedPropertyName(property.name)) this.visit(property.name.expression, scope, ownerId)
    if (ts.isPropertyAssignment(property)) {
      this.visit(property.initializer, scope, ownerId)
      return
    }
    const methodScope = createTsScope(ownerId, 'function', scope)
    methodScope.thisTarget = { kind: 'opaque' }
    this.bindSignature(property, methodScope, ownerId)
    this.visitBody(property, methodScope, ownerId)
  }

  private visitAnonymousFunction(node: TsFunctionExpression, scope: TsScopeRecord, ownerId: string): void {
    const functionScope = createTsScope(ownerId, 'function', scope)
    if (ts.isFunctionExpression(node)) functionScope.thisTarget = { kind: 'opaque' }
    this.bindSignature(node, functionScope, ownerId)
    this.visitBody(node, functionScope, ownerId)
  }

  private visitBody(node: ts.FunctionLikeDeclaration, functionScope: TsScopeRecord, ownerId: string): void {
    if (node.body === undefined) return
    if (!ts.isBlock(node.body)) {
      this.visit(node.body, functionScope, ownerId)
      return
    }
    for (const statement of node.body.statements) this.visit(statement, functionScope, ownerId)
  }

  // ---- types ----

  private visitType(node: ts.TypeNode, scope: TsScopeRecord, ownerId: string): void {
    if (ts.isTypeReferenceNode(node)) this.addReference('value', ownerId, node.typeName, scope)
    else if (ts.isTypeQueryNode(node)) this.addReference('value', ownerId, node.exprName, scope)
    else if (ts.isExpressionWithTypeArguments(node)) this.visit(node.expression, scope, ownerId)
    if (ts.isTypeReferenceNode(node) || ts.isTypeQueryNode(node) || ts.isExpressionWithTypeArguments(node)) {
      for (const argument of node.typeArguments ?? []) this.visitType(argument, scope, ownerId)
      return
    }
    this.visitTypesUnder(node, scope, ownerId)
  }

  /** Names inside a type that are no type reference (property names, parameter names) are passed over. */
  private visitTypesUnder(node: ts.Node, scope: TsScopeRecord, ownerId: string): void {
    ts.forEachChild(node, child => {
      if (ts.isTypeNode(child)) this.visitType(child, scope, ownerId)
      else this.visitTypesUnder(child, scope, ownerId)
    })
  }

  // ---- calls ----

  private visitCall(call: ts.CallExpression | ts.NewExpression, scope: TsScopeRecord, ownerId: string, kind: 'call' | 'declares'): void {
    if (ts.isCallExpression(call) && (this.addDynamicImport(call, ownerId) || this.visitTestCall(call, scope, ownerId))) return
    this.visitCallee(call.expression, scope, ownerId, kind, this.lineOf(call))
    for (const typeArgument of call.typeArguments ?? []) this.visitType(typeArgument, scope, ownerId)
    for (const argument of call.arguments ?? []) this.visit(argument, scope, ownerId)
  }

  private visitCallee(written: ts.Expression, scope: TsScopeRecord, ownerId: string, kind: 'call' | 'declares', line: number): void {
    const callee = unwrapTsExpression(written)
    const isNamed = ts.isIdentifier(callee) || ts.isPropertyAccessExpression(callee) || callee.kind === ts.SyntaxKind.SuperKeyword || callee.kind === ts.SyntaxKind.ThisKeyword
    if (!isNamed || isOnLiteral(callee)) {
      this.visit(callee, scope, ownerId)
      return
    }
    this.addReference(kind, ownerId, callee, scope, line)
    // In `a.b.c()` the receiver `a.b` is read as well.
    if (!ts.isPropertyAccessExpression(callee)) return
    const receiver = unwrapTsExpression(callee.expression)
    if (isTsNameChain(receiver)) this.addReference('receiver', ownerId, receiver, scope)
    else this.visit(receiver, scope, ownerId)
  }

  private addDynamicImport(call: ts.CallExpression, ownerId: string): boolean {
    const isImport = call.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(call.expression) && call.expression.text === 'require')
    const specifier = call.arguments[0]
    if (!isImport || specifier === undefined || !ts.isStringLiteralLike(specifier)) return false
    this.addPendingImport(ownerId, specifier.text, '', call)
    return true
  }

  private visitTestCall(call: ts.CallExpression, scope: TsScopeRecord, ownerId: string): boolean {
    const rootName = testCallRootNameOf(call.expression)
    const title = call.arguments[0]
    const callback = call.arguments.map(functionExpressionOf).findLast(argument => argument !== undefined)
    if (rootName === undefined || title === undefined || !ts.isStringLiteralLike(title) || callback === undefined) return false
    const isTest = TEST_CALL_NAMES.includes(rootName)
    if (!isTest && !TEST_GROUP_CALL_NAMES.includes(rootName)) return false
    for (const argument of call.arguments.slice(1)) {
      if (functionExpressionOf(argument) !== callback) this.visit(argument, scope, ownerId)
    }
    if (!isTest) {
      const groupScope = createTsScope(ownerId, 'function', scope)
      groupScope.testTitlePrefix = `${scope.testTitlePrefix}${title.text} > `
      this.bindSignature(callback, groupScope, ownerId)
      this.visitBody(callback, groupScope, ownerId)
      return true
    }
    const name = `${scope.testTitlePrefix}${title.text}`
    const nodeId = `${this.moduleId}.${name}`
    this.addNode({ nodeId, kind: 'function', name, declaration: call, containerId: this.moduleId, signature: this.functionSignatureOf(callback), isAsync: hasModifier(callback, ts.ModifierFlags.Async), isTest: true })
    this.visitFunctionNodeBody(callback, nodeId, scope)
    return true
  }

  // ---- functions ----

  private extractFunctionDeclaration(node: ts.FunctionDeclaration, scope: TsScopeRecord): void {
    const name = node.name?.text ?? DEFAULT_EXPORT_NAME
    const nodeId = `${scope.nodeId}.${name}`
    this.addNode({ nodeId, kind: 'function', name, declaration: node, containerId: scope.nodeId, signature: this.functionSignatureOf(node), isAsync: hasModifier(node, ts.ModifierFlags.Async) })
    this.bindDefinition(node, scope, name, nodeId)
    this.visitFunctionNodeBody(node, nodeId, scope)
  }

  private visitFunctionNodeBody(node: ts.FunctionLikeDeclaration, nodeId: string, scope: TsScopeRecord, thisTarget?: TsThisTarget, classScope?: TsScopeRecord): void {
    const functionScope = createTsScope(nodeId, 'function', scope)
    functionScope.thisTarget = thisTarget ?? (ts.isArrowFunction(node) ? undefined : { kind: 'opaque' })
    this.bindSignature(node, functionScope, nodeId, classScope)
    if (node.type !== undefined) this.extraction.returnAnnotations.set(nodeId, [node.type, functionScope])
    this.visitBody(node, functionScope, nodeId)
  }

  private bindSignature(node: ts.FunctionLikeDeclaration, functionScope: TsScopeRecord, ownerId: string, classScope?: TsScopeRecord): void {
    this.bindTypeParameters(node.typeParameters, functionScope, ownerId)
    for (const parameter of node.parameters) {
      this.bindParameter(parameter, functionScope, ownerId)
      const isProperty = hasModifier(parameter, ts.ModifierFlags.ParameterPropertyModifier)
      if (classScope !== undefined && isProperty && ts.isIdentifier(parameter.name)) this.addHints(classScope.attributeHints, parameter.name.text, parameter.type, parameter.initializer, functionScope)
    }
    if (node.type !== undefined) this.visitType(node.type, functionScope, ownerId)
  }

  private bindParameter(parameter: ts.ParameterDeclaration, functionScope: TsScopeRecord, ownerId: string): void {
    if (parameter.type !== undefined) this.visitType(parameter.type, functionScope, ownerId)
    this.visitOptional(parameter.initializer, functionScope, ownerId)
    if (!ts.isIdentifier(parameter.name)) {
      this.bindPattern(parameter.name, functionScope, ownerId)
      return
    }
    const name = parameter.name.text
    functionScope.bindings.set(name, { kind: 'local' })
    // `...items: T[]` holds a list of T: the name itself is no instance of the annotation.
    if (parameter.dotDotDotToken !== undefined || (parameter.type === undefined && parameter.initializer === undefined)) this.hintsOf(functionScope.hints, name).opaque = true
    else this.addHints(functionScope.hints, name, parameter.type, parameter.initializer, functionScope)
  }

  private bindTypeParameters(typeParameters: ts.NodeArray<ts.TypeParameterDeclaration> | undefined, scope: TsScopeRecord, ownerId: string): void {
    for (const typeParameter of typeParameters ?? []) {
      this.bindOpaqueLocal(scope, typeParameter.name.text)
      this.visitTypesUnder(typeParameter, scope, ownerId)
    }
  }

  // ---- classes ----

  private extractClassDeclaration(node: ts.ClassDeclaration, scope: TsScopeRecord): void {
    const name = node.name?.text ?? DEFAULT_EXPORT_NAME
    this.extractClassNode(node, scope, name, node)
    this.bindDefinition(node, scope, name, `${scope.nodeId}.${name}`)
  }

  private extractClassNode(node: ts.ClassLikeDeclaration, scope: TsScopeRecord, name: string, declaration: ts.Node): void {
    const nodeId = `${scope.nodeId}.${name}`
    this.addNode({ nodeId, kind: 'class', name, declaration, containerId: scope.nodeId, signature: this.heritageSignatureOf(node) })
    const classScope = createTsScope(nodeId, 'class', scope)
    this.extraction.classScopes.set(nodeId, classScope)
    this.visitDecorators(node, scope, nodeId)
    this.visitHeritage(node, classScope, scope, nodeId)
    for (const member of node.members) this.extractClassMember(member, { classScope, classKey: nodeId, ownerId: nodeId, membersAreNodes: true })
  }

  /**
   * A class expression inside a variable's initializer (`ontologyGateway({…}, class { … })`)
   * gives its methods to the variable: they are the variable's member nodes.
   */
  private visitClassExpression(node: ts.ClassExpression, scope: TsScopeRecord, ownerId: string): void {
    const memberClassKey = `${ownerId}#class`
    const membersAreNodes = this.variableOwnerIds.has(ownerId) && !this.extraction.classScopes.has(memberClassKey)
    const classKey = membersAreNodes ? memberClassKey : `${memberClassKey}:${node.pos}`
    const classScope = createTsScope(ownerId, 'class', scope)
    this.extraction.classScopes.set(classKey, classScope)
    this.visitDecorators(node, scope, ownerId)
    this.visitHeritage(node, classScope, scope, ownerId)
    for (const member of node.members) this.extractClassMember(member, { classScope, classKey, ownerId, membersAreNodes })
  }

  private visitHeritage(node: ts.ClassLikeDeclaration | ts.InterfaceDeclaration, classScope: TsScopeRecord, scope: TsScopeRecord, ownerId: string): void {
    for (const clause of node.heritageClauses ?? []) {
      const isClassExtends = clause.token === ts.SyntaxKind.ExtendsKeyword && !ts.isInterfaceDeclaration(node)
      for (const base of clause.types) this.visitHeritageType(base, isClassExtends ? classScope : undefined, scope, ownerId)
    }
  }

  private visitHeritageType(base: ts.ExpressionWithTypeArguments, extendingScope: TsScopeRecord | undefined, scope: TsScopeRecord, ownerId: string): void {
    for (const typeArgument of base.typeArguments ?? []) this.visitType(typeArgument, scope, ownerId)
    if (!isTsNameChain(base.expression)) {
      this.visit(base.expression, scope, ownerId)
      return
    }
    if (extendingScope !== undefined) extendingScope.baseExpression = base.expression
    this.addReference('base', ownerId, base.expression, scope)
  }

  private visitDecorators(node: ts.Node, scope: TsScopeRecord, ownerId: string): void {
    if (!ts.canHaveDecorators(node)) return
    for (const decorator of ts.getDecorators(node) ?? []) {
      const applied = unwrapTsExpression(decorator.expression)
      if (ts.isCallExpression(applied)) this.visitCall(applied, scope, ownerId, 'declares')
      else this.visitCallee(applied, scope, ownerId, 'declares', this.lineOf(decorator))
    }
  }

  private extractClassMember(member: ts.ClassElement, context: TsClassMemberContext): void {
    const { classScope, classKey, ownerId } = context
    if (ts.isClassStaticBlockDeclaration(member)) {
      const blockScope = createTsScope(ownerId, 'function', classScope)
      blockScope.thisTarget = { kind: 'class', classKey, isStatic: true }
      for (const statement of member.body.statements) this.visit(statement, blockScope, ownerId)
    } else if (ts.isIndexSignatureDeclaration(member)) {
      this.visitTypesUnder(member, classScope, ownerId)
    } else if (ts.isPropertyDeclaration(member)) {
      this.extractClassProperty(member, context)
    } else if (ts.isConstructorDeclaration(member) || ts.isMethodDeclaration(member) || ts.isAccessor(member)) {
      this.extractClassMethod(member, member, ts.isConstructorDeclaration(member) ? 'constructor' : memberNameOf(member.name), context)
    }
  }

  private extractClassMethod(member: ts.ClassElement, method: TsClassMethod | TsFunctionExpression, name: string | undefined, context: TsClassMemberContext): void {
    const { classScope, classKey, ownerId } = context
    const thisTarget: TsThisTarget = { kind: 'class', classKey, isStatic: hasModifier(member, ts.ModifierFlags.Static) }
    if (member.name !== undefined && ts.isComputedPropertyName(member.name)) this.visit(member.name.expression, classScope, ownerId)
    if (name === undefined || !context.membersAreNodes) {
      const methodScope = createTsScope(ownerId, 'function', classScope)
      methodScope.thisTarget = thisTarget
      this.visitDecorators(member, classScope, ownerId)
      this.bindSignature(method, methodScope, ownerId, ts.isConstructorDeclaration(method) ? classScope : undefined)
      this.visitBody(method, methodScope, ownerId)
      return
    }
    const nodeId = `${classScope.nodeId}.${name}`
    this.addNode({ nodeId, kind: 'method', name, declaration: member, containerId: classScope.nodeId, signature: this.functionSignatureOf(method), isAsync: hasModifier(method, ts.ModifierFlags.Async) })
    classScope.bindings.set(name, { kind: 'definition', nodeId })
    this.visitDecorators(member, classScope, nodeId)
    this.visitFunctionNodeBody(method, nodeId, classScope, thisTarget, ts.isConstructorDeclaration(method) ? classScope : undefined)
  }

  private extractClassProperty(member: ts.PropertyDeclaration, context: TsClassMemberContext): void {
    const { classScope, classKey, ownerId } = context
    const name = memberNameOf(member.name)
    const functionInitializer = functionExpressionOf(member.initializer)
    if (functionInitializer !== undefined) {
      this.extractClassMethod(member, functionInitializer, name, context)
      return
    }
    if (ts.isComputedPropertyName(member.name)) this.visit(member.name.expression, classScope, ownerId)
    const isNode = name !== undefined && context.membersAreNodes
    const valueOwnerId = isNode ? `${classScope.nodeId}.${name}` : ownerId
    const initializerScope = createTsScope(valueOwnerId, 'function', classScope)
    initializerScope.thisTarget = { kind: 'class', classKey, isStatic: hasModifier(member, ts.ModifierFlags.Static) }
    if (isNode) {
      this.addVariableNode(valueOwnerId, name, member, classScope.nodeId, member.type, member.initializer)
      classScope.bindings.set(name, { kind: 'definition', nodeId: valueOwnerId })
      this.addHints(classScope.hints, name, member.type, member.initializer, initializerScope)
      this.extraction.variableScopes.set(valueOwnerId, classScope)
    } else if (name !== undefined) {
      this.addHints(classScope.attributeHints, name, member.type, member.initializer, initializerScope)
    }
    this.visitDecorators(member, classScope, valueOwnerId)
    if (member.type !== undefined) this.visitType(member.type, classScope, valueOwnerId)
    if (member.initializer !== undefined) this.visitInitializer(member.initializer, initializerScope, valueOwnerId)
  }

  private extractInterface(node: ts.InterfaceDeclaration, scope: TsScopeRecord): void {
    const name = node.name.text
    const nodeId = `${scope.nodeId}.${name}`
    this.addNode({ nodeId, kind: 'class', name, declaration: node, containerId: scope.nodeId, signature: this.heritageSignatureOf(node) })
    this.bindDefinition(node, scope, name, nodeId)
    const interfaceScope = createTsScope(nodeId, 'class', scope)
    this.extraction.classScopes.set(nodeId, interfaceScope)
    this.visitHeritage(node, interfaceScope, scope, nodeId)
    const memberScope = createTsScope(nodeId, 'function', scope)
    this.bindTypeParameters(node.typeParameters, memberScope, nodeId)
    for (const member of node.members) this.visitTypesUnder(member, memberScope, nodeId)
  }

  private extractEnum(node: ts.EnumDeclaration, scope: TsScopeRecord): void {
    const name = node.name.text
    const nodeId = `${scope.nodeId}.${name}`
    this.addNode({ nodeId, kind: 'class', name, declaration: node, containerId: scope.nodeId })
    this.bindDefinition(node, scope, name, nodeId)
    const enumScope = createTsScope(nodeId, 'class', scope)
    this.extraction.classScopes.set(nodeId, enumScope)
    for (const member of node.members) {
      const memberName = memberNameOf(member.name)
      if (memberName === undefined) continue
      const memberId = `${nodeId}.${memberName}`
      this.addVariableNode(memberId, memberName, member, nodeId, undefined, member.initializer)
      enumScope.bindings.set(memberName, { kind: 'definition', nodeId: memberId })
      this.extraction.variableScopes.set(memberId, enumScope)
      this.visitOptional(member.initializer, scope, memberId)
    }
  }

  private extractTypeAlias(node: ts.TypeAliasDeclaration, scope: TsScopeRecord): void {
    const name = node.name.text
    const nodeId = `${scope.nodeId}.${name}`
    this.addNode({ nodeId, kind: 'variable', name, declaration: node, containerId: scope.nodeId, signature: this.truncated(`= ${tsSourceTextOf(node.type, this.sourceFile)}`) })
    this.bindDefinition(node, scope, name, nodeId)
    const aliasScope = createTsScope(nodeId, 'function', scope)
    this.bindTypeParameters(node.typeParameters, aliasScope, nodeId)
    this.visitType(node.type, aliasScope, nodeId)
  }

  // ---- variables ----

  private extractVariableStatement(statement: ts.VariableStatement, scope: TsScopeRecord, ownerId: string): void {
    const { declarations } = statement.declarationList
    if (scope.kind !== 'module') {
      this.bindLocalDeclarations(statement.declarationList, scope, ownerId, false)
      return
    }
    for (const declaration of declarations) {
      if (ts.isIdentifier(declaration.name)) this.extractModuleVariable(declaration, declaration.name.text, declarations.length === 1 ? statement : declaration, scope)
      else this.bindLocalDeclaration(declaration, scope, ownerId, false)
    }
  }

  private extractModuleVariable(declaration: ts.VariableDeclaration, name: string, located: ts.Node, scope: TsScopeRecord): void {
    const nodeId = `${scope.nodeId}.${name}`
    const { initializer } = declaration
    const functionInitializer = functionExpressionOf(initializer)
    const unwrapped = initializer === undefined ? undefined : unwrapTsExpression(initializer)
    this.bindDefinition(declaration, scope, name, nodeId)
    if (functionInitializer !== undefined) {
      this.addNode({ nodeId, kind: 'function', name, declaration: located, containerId: scope.nodeId, signature: this.functionSignatureOf(functionInitializer), isAsync: hasModifier(functionInitializer, ts.ModifierFlags.Async) })
      this.visitFunctionNodeBody(functionInitializer, nodeId, scope)
      return
    }
    if (unwrapped !== undefined && ts.isClassExpression(unwrapped)) {
      this.extractClassNode(unwrapped, scope, name, located)
      return
    }
    this.addVariableNode(nodeId, name, located, scope.nodeId, declaration.type, initializer)
    this.variableOwnerIds.add(nodeId)
    this.addHints(scope.hints, name, declaration.type, initializer, scope)
    this.extraction.variableScopes.set(nodeId, scope)
    if (declaration.type !== undefined) this.visitType(declaration.type, scope, nodeId)
    if (initializer !== undefined) this.visitInitializer(initializer, scope, nodeId)
  }

  /** The call a variable is initialized with declares it; anything else in the initializer is read by it. */
  private visitInitializer(initializer: ts.Expression, scope: TsScopeRecord, ownerId: string): void {
    let current = initializer
    for (;;) {
      if (ts.isAsExpression(current) || ts.isSatisfiesExpression(current)) this.visitType(current.type, scope, ownerId)
      else if (!ts.isParenthesizedExpression(current) && !ts.isNonNullExpression(current)) break
      current = current.expression
    }
    if (ts.isCallExpression(current)) this.visitCall(current, scope, ownerId, 'declares')
    else this.visit(current, scope, ownerId)
  }

  private addVariableNode(nodeId: string, name: string, declaration: ts.Node, containerId: string, type: ts.TypeNode | undefined, initializer: ts.Expression | undefined): void {
    const assigned = initializer === undefined ? undefined : this.declaringCallOf(initializer)
    const signatureParts = [
      ...(type === undefined ? [] : [`: ${tsSourceTextOf(type, this.sourceFile)}`]),
      ...(initializer === undefined ? [] : [this.truncated(`= ${tsSourceTextOf(initializer, this.sourceFile)}`)]),
    ]
    this.addNode({
      nodeId,
      kind: 'variable',
      name,
      declaration,
      containerId,
      signature: signatureParts.join(' '),
      assignedCallName: assigned === undefined ? '' : tsSourceTextOf(unwrapTsExpression(assigned.expression), this.sourceFile),
    })
  }

  private declaringCallOf(initializer: ts.Expression): ts.CallExpression | ts.NewExpression | undefined {
    let current = initializer
    while (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current)) current = current.expression
    return ts.isCallExpression(current) || ts.isNewExpression(current) ? current : undefined
  }

  private bindLocalDeclarations(list: ts.VariableDeclarationList, scope: TsScopeRecord, ownerId: string, isOpaque: boolean): void {
    for (const declaration of list.declarations) this.bindLocalDeclaration(declaration, scope, ownerId, isOpaque)
  }

  private bindLocalDeclaration(declaration: ts.VariableDeclaration, scope: TsScopeRecord, ownerId: string, isOpaque: boolean): void {
    if (declaration.type !== undefined) this.visitType(declaration.type, scope, ownerId)
    this.visitOptional(declaration.initializer, scope, ownerId)
    if (!ts.isIdentifier(declaration.name)) {
      this.bindPattern(declaration.name, scope, ownerId)
      return
    }
    const name = declaration.name.text
    if (isOpaque) {
      this.bindOpaqueLocal(scope, name)
      return
    }
    if (!scope.bindings.has(name)) scope.bindings.set(name, { kind: 'local' })
    this.addHints(scope.hints, name, declaration.type, declaration.initializer, scope)
  }

  private bindPattern(name: ts.BindingName, scope: TsScopeRecord, ownerId: string): void {
    if (ts.isIdentifier(name)) {
      this.bindOpaqueLocal(scope, name.text)
      return
    }
    for (const element of name.elements) {
      if (ts.isOmittedExpression(element)) continue
      if (element.propertyName !== undefined && ts.isComputedPropertyName(element.propertyName)) this.visit(element.propertyName.expression, scope, ownerId)
      this.visitOptional(element.initializer, scope, ownerId)
      this.bindPattern(element.name, scope, ownerId)
    }
  }

  private bindOpaqueLocal(scope: TsScopeRecord, name: string): void {
    if (!scope.bindings.has(name)) scope.bindings.set(name, { kind: 'local' })
    this.hintsOf(scope.hints, name).opaque = true
  }

  private hintsOf(hintsByName: Map<string, TsValueHints>, name: string): TsValueHints {
    const existing = hintsByName.get(name)
    if (existing !== undefined) return existing
    const created: TsValueHints = { annotations: [], values: [], opaque: false }
    hintsByName.set(name, created)
    return created
  }

  private addHints(hintsByName: Map<string, TsValueHints>, name: string, type: ts.TypeNode | undefined, initializer: ts.Expression | undefined, scope: TsScopeRecord): void {
    const hints = this.hintsOf(hintsByName, name)
    if (type !== undefined) hints.annotations.push([type, scope])
    else if (initializer !== undefined) hints.values.push([initializer, scope])
  }

  private recordThisAttributeHint(assignment: ts.BinaryExpression, scope: TsScopeRecord): void {
    const { left } = assignment
    if (assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken || !ts.isPropertyAccessExpression(left) || left.expression.kind !== ts.SyntaxKind.ThisKeyword) return
    const thisTarget = thisTargetOfTsScope(scope)
    if (thisTarget.kind !== 'class' || thisTarget.isStatic) return
    const classScope = this.extraction.classScopes.get(thisTarget.classKey)
    if (classScope === undefined) return
    const name = left.name.text
    // A declared property is a member node and keeps its hints with the class's own names.
    this.addHints(classScope.bindings.has(name) ? classScope.hints : classScope.attributeHints, name, undefined, assignment.right, scope)
  }

  // ---- imports and exports ----

  private extractImport(node: ts.ImportDeclaration, scope: TsScopeRecord): void {
    if (!ts.isStringLiteralLike(node.moduleSpecifier)) return
    const specifier = node.moduleSpecifier.text
    const clause = node.importClause
    const namedBindings = clause?.namedBindings
    if (clause?.name !== undefined) this.addImportNode(node, scope, clause.name.text, specifier, DEFAULT_EXPORT_NAME)
    if (namedBindings !== undefined && ts.isNamespaceImport(namedBindings)) this.addImportNode(node, scope, namedBindings.name.text, specifier, '*')
    if (namedBindings === undefined || ts.isNamespaceImport(namedBindings)) {
      if (clause === undefined) this.addPendingImport(scope.nodeId, specifier, '', node)
      return
    }
    for (const element of namedBindings.elements) this.addImportNode(node, scope, element.name.text, specifier, (element.propertyName ?? element.name).text)
  }

  private addImportNode(statement: ts.ImportDeclaration, scope: TsScopeRecord, localName: string, specifier: string, importedName: string): void {
    this.addNode({ nodeId: `${scope.nodeId}#import:${localName}`, kind: 'import', name: localName, declaration: statement, containerId: scope.nodeId, signature: tsSourceTextOf(statement, this.sourceFile) }, `${scope.nodeId}.${localName}`, `${specifier}#${importedName}`)
    scope.bindings.set(localName, { kind: 'import', moduleName: this.moduleNameOfSpecifier(specifier), specifier, importedName })
    this.addPendingImport(scope.nodeId, specifier, importedName === '*' ? '' : importedName, statement)
  }

  private addPendingImport(sourceId: string, specifier: string, importedName: string, located: ts.Node): void {
    this.extraction.imports.push({ sourceId, moduleName: this.moduleNameOfSpecifier(specifier), specifier, importedName, line: this.lineOf(located) })
  }

  private extractExportDeclaration(node: ts.ExportDeclaration, scope: TsScopeRecord): void {
    const specifier = node.moduleSpecifier !== undefined && ts.isStringLiteralLike(node.moduleSpecifier) ? node.moduleSpecifier.text : undefined
    const moduleName = specifier === undefined ? '' : this.moduleNameOfSpecifier(specifier)
    const clause = node.exportClause
    if (specifier !== undefined && clause === undefined) {
      scope.starExports.push({ moduleName, specifier })
      this.addPendingImport(scope.nodeId, specifier, '*', node)
    } else if (specifier !== undefined && clause !== undefined && ts.isNamespaceExport(clause)) {
      scope.exports.set(clause.name.text, { kind: 'import', moduleName, specifier, importedName: '*' })
      this.addPendingImport(scope.nodeId, specifier, '', node)
    }
    if (clause === undefined || !ts.isNamedExports(clause)) return
    for (const element of clause.elements) {
      const writtenName = (element.propertyName ?? element.name).text
      if (specifier === undefined) {
        scope.exports.set(element.name.text, { kind: 'alias', localName: writtenName })
        continue
      }
      scope.exports.set(element.name.text, { kind: 'import', moduleName, specifier, importedName: writtenName })
      this.addPendingImport(scope.nodeId, specifier, writtenName, node)
    }
  }

  private extractExportAssignment(node: ts.ExportAssignment, scope: TsScopeRecord): void {
    if (node.isExportEquals === true) {
      this.visit(node.expression, scope, scope.nodeId)
      return
    }
    if (ts.isIdentifier(node.expression)) {
      scope.exports.set(DEFAULT_EXPORT_NAME, { kind: 'alias', localName: node.expression.text })
      return
    }
    const nodeId = `${scope.nodeId}.${DEFAULT_EXPORT_NAME}`
    this.addVariableNode(nodeId, DEFAULT_EXPORT_NAME, node, scope.nodeId, undefined, node.expression)
    this.variableOwnerIds.add(nodeId)
    scope.exports.set(DEFAULT_EXPORT_NAME, { kind: 'definition', nodeId })
    this.visitInitializer(node.expression, scope, nodeId)
  }

  // ---- bookkeeping ----

  private bindDefinition(declaration: ts.Declaration, scope: TsScopeRecord, name: string, nodeId: string): void {
    const binding: TsNameBinding = { kind: 'definition', nodeId }
    scope.bindings.set(name, binding)
    if (scope.kind !== 'module' || !hasModifier(declaration, ts.ModifierFlags.Export)) return
    scope.exports.set(hasModifier(declaration, ts.ModifierFlags.Default) ? DEFAULT_EXPORT_NAME : name, binding)
  }

  /** A name declared more than once (overloads, merged declarations) keeps its last node; every body's references stay. */
  private addNode(declared: TsDeclaredNode, qualifiedName = declared.nodeId, importTarget = ''): void {
    const startLine = this.lineOf(declared.declaration)
    this.extraction.nodes.set(declared.nodeId, {
      nodeId: declared.nodeId,
      kind: declared.kind,
      name: declared.name,
      qualifiedName,
      filePath: this.extraction.moduleFile.filePath,
      startLine,
      endLine: this.sourceFile.getLineAndCharacterOfPosition(declared.declaration.end).line + 1,
      docstring: this.docstringOf(declared.declaration),
      signature: declared.signature ?? '',
      isAsync: declared.isAsync ?? false,
      isTest: declared.isTest ?? false,
      assignedCallName: declared.assignedCallName ?? '',
      importTarget,
    })
    this.extraction.containsEdges.set(declared.nodeId, { sourceId: declared.containerId, targetId: declared.nodeId, kind: 'contains', line: startLine })
  }

  private addReference(kind: TsPendingReferenceKind, sourceId: string, expression: ts.Node, scope: TsScopeRecord, line = this.lineOf(expression)): void {
    this.extraction.references.push({ kind, sourceId, expression, scope, line, sourceFile: this.sourceFile })
  }

  private lineOf(node: ts.Node): number {
    return this.sourceFile.getLineAndCharacterOfPosition(node.getStart(this.sourceFile)).line + 1
  }

  private truncated(text: string): string {
    return text.length > SIGNATURE_VALUE_LIMIT ? `${text.slice(0, SIGNATURE_VALUE_LIMIT)}…` : text
  }

  private functionSignatureOf(node: ts.FunctionLikeDeclaration): string {
    const parameters = node.parameters.map(parameter => tsSourceTextOf(parameter, this.sourceFile)).join(', ')
    return node.type === undefined ? `(${parameters})` : `(${parameters}): ${tsSourceTextOf(node.type, this.sourceFile)}`
  }

  private heritageSignatureOf(node: ts.ClassLikeDeclaration | ts.InterfaceDeclaration): string {
    return (node.heritageClauses ?? []).map(clause => tsSourceTextOf(clause, this.sourceFile)).join(' ')
  }

  /**
   * The file's leading JSDoc is the module's when a module tag says so, when
   * the first statement is an import or export, or when that statement has a
   * JSDoc of its own behind it.
   */
  private findModuleDoc(): ts.CommentRange | undefined {
    const first = this.sourceFile.statements[0]
    const text = this.sourceFile.text
    const docs = (ts.getLeadingCommentRanges(text, 0) ?? []).filter(range => text.startsWith('/**', range.pos))
    const leading = docs[0]
    if (leading === undefined) return undefined
    const isTagged = MODULE_DOC_TAGS.some(tag => new RegExp(`@${tag}\\b`).test(text.slice(leading.pos, leading.end)))
    const belongsToModule = isTagged || docs.length > 1 || first === undefined || ts.isImportDeclaration(first) || ts.isExportDeclaration(first)
    return belongsToModule ? leading : undefined
  }

  private moduleDocstring(): string {
    if (this.moduleDoc === undefined) return ''
    const lines = this.sourceFile.text.slice(this.moduleDoc.pos + 3, this.moduleDoc.end - 2).split('\n').map(line => line.replace(/^\s*\*?\s*/, '').trim())
    return lines.find(line => line !== '' && !line.startsWith('@')) ?? ''
  }

  private docstringOf(node: ts.Node): string {
    const doc = ts.getJSDocCommentsAndTags(node).findLast(ts.isJSDoc)
    if (doc === undefined || doc.pos === this.moduleDoc?.pos) return ''
    const text = ts.getTextOfJSDocComment(doc.comment) ?? ''
    return text.split('\n').map(line => line.trim()).find(line => line !== '') ?? ''
  }
}
