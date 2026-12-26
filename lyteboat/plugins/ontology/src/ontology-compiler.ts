/**
 * The ontology compiler: imports the declarations of the domain directories,
 * scans the code graph, builds the ontology graph, and checks it. The Chinese
 * text of an issue is the wording of the engine this is ported from
 * (`ontology_compiler.py`), which the Studio page and the CLI show as is.
 * @module @lyteboat/ontology/ontology-compiler
 */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { OntologyDomainData, OntologyIssue } from '@lyteboat/contracts/ontology'
import { buildTsCodeGraph, tsModuleNameOf } from './code-graph/index.ts'
import type { TsCodeGraph } from './code-graph/index.ts'
import { checkOntology } from './ontology-checks.ts'
import type { OntologyDomainDeclaration } from './ontology-declarations.ts'
import type { OntologyGraph } from './ontology-graph.ts'
import { buildOntologyGraph } from './ontology-graph-builder.ts'
import { OntologyRegistry } from './ontology-registry.ts'

/** A domain's sources: every file under it is imported, so it holds declarations only. */
const ONTOLOGY_DOMAIN_SOURCE_DIR = 'src'
/** Where a TypeScript domain's build is: `src/x.ts` is imported as `lib/x.js`. */
const ONTOLOGY_DOMAIN_BUILD_DIR = 'lib'
const ONTOLOGY_TESTS_DIR = 'tests'
/** The module that makes a directory a domain; its default export is `ontologyDomain({…})`. */
const DOMAIN_ROOT_MODULE_NAME = 'index'
const SOURCE_FILE = /\.(?:m?ts|m?js)$/u
const TYPE_DECLARATION_FILE = /\.d\.m?ts$/u
const TEST_FILE = /\.(?:spec|test)\.(?:m?ts|m?js)$/u
const SKIPPED_DIRECTORIES: readonly string[] = ['node_modules', ONTOLOGY_DOMAIN_BUILD_DIR]
const VERSION_ID_LENGTH = 16

function refusalMessage(issues: readonly OntologyIssue[]): string {
  const [first] = issues
  return first === undefined ? '本体有错误' : `本体有 ${issues.length} 处错误，第一处：${first.code} ${first.message}（${first.filePath}:${first.line}）`
}

/** The ontology has errors and cannot be loaded. `issues` are all of them. */
export class OntologyLoadRefused extends Error {
  constructor(readonly issues: readonly OntologyIssue[]) {
    super(refusalMessage(issues))
    this.name = 'OntologyLoadRefused'
  }
}

/** One compilation: the graph, the registry, and what the checks found. */
export class OntologyCompilation {
  constructor(readonly graph: OntologyGraph, readonly registry: OntologyRegistry, readonly issues: readonly OntologyIssue[]) {}

  /** The findings that are errors. */
  get errors(): OntologyIssue[] {
    return this.issues.filter(issue => issue.severity === 'error')
  }

  /** The findings that are warnings. */
  get warnings(): OntologyIssue[] {
    return this.issues.filter(issue => issue.severity === 'warning')
  }

  /** @throws {OntologyLoadRefused} when there is an error: the runners take a checked ontology only. */
  requireLoadable(): void {
    const errors = this.errors
    if (errors.length > 0) throw new OntologyLoadRefused(errors)
  }
}

function posixPath(path: string): string {
  return path.split(sep).join('/')
}

function relativeToRoot(path: string, root: string): string {
  const relativePath = relative(root, path)
  return relativePath.startsWith('..') || isAbsolute(relativePath) ? posixPath(path) : posixPath(relativePath)
}

/** The source files under a directory, in path order; dot directories, `node_modules`, and builds are skipped. */
function sourceFilesUnder(directory: string): string[] {
  if (!existsSync(directory)) return []
  const files: string[] = []
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !SKIPPED_DIRECTORIES.includes(entry.name)) walk(path)
      } else if (SOURCE_FILE.test(entry.name) && !TYPE_DECLARATION_FILE.test(entry.name)) {
        files.push(path)
      }
    }
  }
  walk(directory)
  return files.sort((left, right) => (posixPath(left) < posixPath(right) ? -1 : 1))
}

/** The files of a domain that hold declarations; test directories and test files are not among them. */
function declarationFiles(domainDir: string): string[] {
  const sourceDir = join(domainDir, ONTOLOGY_DOMAIN_SOURCE_DIR)
  return sourceFilesUnder(sourceDir).filter((path) => {
    const directories = posixPath(relative(sourceDir, path)).split('/').slice(0, -1)
    return !directories.includes(ONTOLOGY_TESTS_DIR) && !TEST_FILE.test(path)
  })
}

function isDomainRootModule(domainDir: string, path: string): boolean {
  return posixPath(relative(join(domainDir, ONTOLOGY_DOMAIN_SOURCE_DIR), path)).replace(SOURCE_FILE, '') === DOMAIN_ROOT_MODULE_NAME
}

/** The file Node imports for a source file: a TypeScript file's build, a JavaScript file itself. */
function importedFileOf(domainDir: string, sourceFile: string): string {
  if (!/\.m?ts$/u.test(sourceFile)) return sourceFile
  const built = relative(join(domainDir, ONTOLOGY_DOMAIN_SOURCE_DIR), sourceFile).replace(/\.ts$/u, '.js').replace(/\.mts$/u, '.mjs')
  return join(domainDir, ONTOLOGY_DOMAIN_BUILD_DIR, built)
}

/**
 * The innermost line of a failure inside the ontology root; the file being
 * imported when no frame of the stack is under the root. A frame in a build
 * is reported as it is: the build is what ran.
 */
function failureSite(error: unknown, root: string, importing: string): { filePath: string; line: number } {
  const stack = error instanceof Error ? error.stack ?? '' : ''
  for (const [, location, line] of stack.matchAll(/((?:file:\/\/)?\/[^\s():]+):(\d+)(?::\d+)?/gu)) {
    if (location === undefined || line === undefined) continue
    const path = location.startsWith('file://') ? fileURLToPath(location) : location
    if (!relative(root, path).startsWith('..')) return { filePath: relativeToRoot(path, root), line: Number(line) }
  }
  return { filePath: relativeToRoot(importing, root), line: 0 }
}

function sameIssue(left: OntologyIssue, right: OntologyIssue): boolean {
  return left.code === right.code && left.message === right.message && left.filePath === right.filePath && left.line === right.line
}

function loadIssue(message: string, filePath: string, line: number, hint: string): OntologyIssue {
  return { code: 'E000', severity: 'error', message, nodeId: '', filePath, line, hint }
}

/** A domain's imported modules, by source file, in path order. */
async function importDomainModules(root: string, domainDir: string, issues: OntologyIssue[]): Promise<Map<string, Readonly<Record<string, unknown>>>> {
  const modules = new Map<string, Readonly<Record<string, unknown>>>()
  for (const sourceFile of declarationFiles(domainDir)) {
    const importedFile = importedFileOf(domainDir, sourceFile)
    if (!existsSync(importedFile)) {
      issues.push(loadIssue(
        `没有构建：找不到 ${relativeToRoot(importedFile, root)}`,
        relativeToRoot(sourceFile, root),
        0,
        '先构建这个领域包，TypeScript 写的领域从 lib/ 导入',
      ))
      continue
    }
    try {
      // A domain module's namespace: export name to value. What it exports is checked by the registry, declaration by declaration.
      modules.set(sourceFile, await import(pathToFileURL(importedFile).href) as Readonly<Record<string, unknown>>)
    } catch (error: unknown) {
      const { filePath, line } = failureSite(error, root, sourceFile)
      const issue = loadIssue(`导入失败：${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`, filePath, line, '先让这个文件能单独导入')
      // One broken file fails every file that imports it; the same site is reported once.
      if (!issues.some(reported => sameIssue(reported, issue))) issues.push(issue)
    }
  }
  return modules
}

/**
 * A module's exports in the order its source declares them. A module
 * namespace lists its names alphabetically; the catalog and the Studio page
 * list a domain's entries as the domain wrote them, so the order comes from
 * the code graph. A name the code graph does not have comes last.
 */
function exportsInSourceOrder(moduleExports: Readonly<Record<string, unknown>>, moduleName: string, codeGraph: TsCodeGraph): Record<string, unknown> {
  const lineOf = (exportName: string): number => codeGraph.node(`${moduleName}.${exportName}`)?.startLine ?? Number.MAX_SAFE_INTEGER
  return Object.fromEntries(Object.entries(moduleExports).sort(([left], [right]) => lineOf(left) - lineOf(right)))
}

function domainDeclarationOf(rootModule: Readonly<Record<string, unknown>> | undefined): OntologyDomainDeclaration | undefined {
  const declared = rootModule?.['default']
  // A boundary check: a domain's root module may export anything, or nothing, as its default.
  if (typeof declared !== 'object' || declared === null || !('ontologyKind' in declared) || declared.ontologyKind !== 'domain') return undefined
  return declared as OntologyDomainDeclaration
}

/** The W102 of a domain without a label or a description; empty when it has both. */
function undescribedDomain(domain: OntologyDomainData, rootModuleFile: string): OntologyIssue[] {
  const missing = [['中文名', domain.label], ['说明', domain.description]].flatMap(([text, value]) => (value === '' && text !== undefined ? [text] : []))
  if (missing.length === 0) return []
  return [{
    code: 'W102',
    severity: 'warning',
    message: `领域 ${domain.name} 没有${missing.join('和')}`,
    nodeId: '',
    filePath: rootModuleFile,
    line: 1,
    hint: '中文名和说明写在这个文件默认导出的 ontologyDomain({ label, description }) 里；目录的领域标题用这两样',
  }]
}

/**
 * The version of an ontology's source: the hash of the path and content of
 * every source file under `root`. One source gives one version.
 * @param root - the ontology root.
 * @returns the version id.
 */
function ontologySourceVersion(root: string): string {
  const digest = createHash('sha256')
  for (const path of sourceFilesUnder(resolve(root))) {
    digest.update(relativeToRoot(path, resolve(root)), 'utf8')
    digest.update('\0')
    digest.update(readFileSync(path))
    digest.update('\0')
  }
  return digest.digest('hex').slice(0, VERSION_ID_LENGTH)
}

/**
 * Compile the ontology under `root`. Each subdirectory with a
 * `src/index.ts` (or `.js`) is a domain, named after the directory. Every
 * file under a domain's `src/` is imported and run, so it holds declarations
 * only; a TypeScript file is imported from its build under `lib/`. A module
 * is imported once per process: after a source change, a new compilation
 * needs a new process. File paths on the graph and in the issues are relative
 * to `root`.
 * @param root - the ontology root.
 * @returns the compilation, with its errors and warnings.
 * @throws when `root` is no directory or has no domain.
 */
export async function compileOntology(root: string): Promise<OntologyCompilation> {
  const ontologyRoot = resolve(root)
  if (!existsSync(ontologyRoot) || !statSync(ontologyRoot).isDirectory()) throw new Error(`本体根目录不存在：${ontologyRoot}`)
  const registry = new OntologyRegistry()
  const domains: OntologyDomainData[] = []
  const issues: OntologyIssue[] = []
  const undescribedDomains: OntologyIssue[] = []
  const moduleFiles = new Map<string, string>()
  const codeGraph = buildTsCodeGraph([ontologyRoot])
  const domainDirs = readdirSync(ontologyRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED_DIRECTORIES.includes(entry.name))
    .map(entry => entry.name)
    .sort()
  for (const domainName of domainDirs) {
    const domainDir = join(ontologyRoot, domainName)
    const sourceFiles = declarationFiles(domainDir)
    const rootModuleFile = sourceFiles.find(path => isDomainRootModule(domainDir, path))
    if (rootModuleFile === undefined) {
      if (sourceFiles.length > 0) {
        issues.push(loadIssue(
          `目录 ${domainName} 里有源码，但没有 ${ONTOLOGY_DOMAIN_SOURCE_DIR}/${DOMAIN_ROOT_MODULE_NAME}.ts，不会被当成领域`,
          domainName,
          0,
          `在这个目录里加一个 ${ONTOLOGY_DOMAIN_SOURCE_DIR}/${DOMAIN_ROOT_MODULE_NAME}.ts，默认导出 ontologyDomain({ label, description })`,
        ))
      }
      continue
    }
    const modules = await importDomainModules(ontologyRoot, domainDir, issues)
    // The root module comes last: a declaration it re-exports belongs to the module that wrote it.
    const registrationOrder = [...[...modules.keys()].filter(path => path !== rootModuleFile), ...modules.has(rootModuleFile) ? [rootModuleFile] : []]
    for (const sourceFile of registrationOrder) {
      const moduleName = tsModuleNameOf(sourceFile, ontologyRoot)
      moduleFiles.set(moduleName, relativeToRoot(sourceFile, ontologyRoot))
      registry.registerModule(domainName, moduleName, exportsInSourceOrder(modules.get(sourceFile) ?? {}, moduleName, codeGraph))
    }
    const rootModule = modules.get(rootModuleFile)
    const declared = domainDeclarationOf(rootModule)
    const domain: OntologyDomainData = { name: domainName, description: declared?.description.trim().split('\n')[0] ?? '', label: declared?.label.trim() ?? '' }
    domains.push(domain)
    // A domain that failed to import has its E000; a missing label is not reported on top.
    if (rootModule !== undefined) undescribedDomains.push(...undescribedDomain(domain, relativeToRoot(rootModuleFile, ontologyRoot)))
  }
  if (domains.length === 0 && issues.length === 0) throw new Error(`${ontologyRoot} 下面一个领域都没有`)
  const graph = buildOntologyGraph({ registry, codeGraph, root: ontologyRoot, versionId: ontologySourceVersion(ontologyRoot), domains, moduleFiles })
  return new OntologyCompilation(graph, registry, [...issues, ...checkOntology(registry, graph), ...undescribedDomains])
}
