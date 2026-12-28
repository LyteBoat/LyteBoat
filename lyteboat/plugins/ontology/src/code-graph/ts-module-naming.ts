/**
 * Which files a code graph scans, the module name of each, and which scanned
 * module a relative import specifier names. The duplicate-name message is the
 * reference implementation's text, kept verbatim so both report alike.
 * @module @lyteboat/ontology/code-graph/ts-module-naming
 */

import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import type { TsCodeDiagnostic } from './ts-code-graph.ts'

/** The file extensions a code graph scans. Declaration files (`.d.ts`) are left out. */
export const TS_CODE_FILE_EXTENSIONS: readonly string[] = ['.ts', '.mts', '.js', '.mjs']

/** Directory names a scan never enters, besides the ones that start with a dot: installed packages and build output. */
export const TS_CODE_SKIPPED_DIRECTORIES: readonly string[] = ['node_modules', 'lib']

const DECLARATION_FILE_PATTERN = /\.d\.m?ts$/
/** The source extension an import may write for a file: `./a.js` names `a.ts`. */
const SOURCE_EXTENSIONS_OF_WRITTEN: Readonly<Record<string, readonly string[]>> = { '.js': ['.ts'], '.mjs': ['.mts'] }

/** A file to scan and its module name. `filePath` is absolute, with `/` separators. */
export interface TsModuleFile {
  moduleName: string
  filePath: string
}

function posixPathOf(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

function extensionOf(filePath: string): string {
  return TS_CODE_FILE_EXTENSIONS.find(extension => filePath.endsWith(extension)) ?? ''
}

/**
 * The module name of a file: its path relative to its root, without extension, `/` as `.`.
 * @param filePath - an absolute file path.
 * @param root - the root the file is under.
 * @returns the module name.
 */
export function tsModuleNameOf(filePath: string, root: string): string {
  const relativePath = posixPathOf(path.relative(root, filePath))
  return relativePath.slice(0, relativePath.length - extensionOf(relativePath).length).split('/').join('.')
}

function isScannedFileName(fileName: string): boolean {
  return extensionOf(fileName) !== '' && !DECLARATION_FILE_PATTERN.test(fileName)
}

function scannedFilesUnder(directory: string): string[] {
  const filePaths: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && !TS_CODE_SKIPPED_DIRECTORIES.includes(entry.name)) filePaths.push(...scannedFilesUnder(entryPath))
    } else if (entry.isFile() && isScannedFileName(entry.name)) {
      filePaths.push(entryPath)
    }
  }
  return filePaths
}

/**
 * List the files under the roots in path order and name each one's module. A
 * file under two roots belongs to the first. When two files get one module
 * name (`a.ts` beside `a.js`), the first in path order stays and the other
 * becomes a diagnostic.
 * @param roots - absolute directories.
 * @returns the files to scan and the diagnostics of the ones left out.
 * @throws when a root is not a directory.
 */
export function discoverTsModuleFiles(roots: readonly string[]): { moduleFiles: TsModuleFile[], diagnostics: TsCodeDiagnostic[] } {
  const rootsByFilePath = new Map<string, string>()
  for (const root of roots) {
    const resolvedRoot = path.resolve(root)
    if (!statSync(resolvedRoot, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`@lyteboat/ontology: the code graph's scan root is not a directory: ${root}`)
    for (const filePath of scannedFilesUnder(resolvedRoot)) {
      if (!rootsByFilePath.has(filePath)) rootsByFilePath.set(filePath, resolvedRoot)
    }
  }
  const moduleFilesByName = new Map<string, TsModuleFile>()
  const diagnostics: TsCodeDiagnostic[] = []
  const scanned = [...rootsByFilePath].map(([filePath, root]) => ({ moduleName: tsModuleNameOf(filePath, root), filePath: posixPathOf(filePath) }))
  scanned.sort((left, right) => (left.filePath < right.filePath ? -1 : left.filePath > right.filePath ? 1 : 0))
  for (const moduleFile of scanned) {
    const kept = moduleFilesByName.get(moduleFile.moduleName)
    if (kept === undefined) {
      moduleFilesByName.set(moduleFile.moduleName, moduleFile)
      continue
    }
    diagnostics.push({ filePath: moduleFile.filePath, line: 0, message: `模块名 ${moduleFile.moduleName} 和 ${kept.filePath} 重复，这个文件没有收进图` })
  }
  return { moduleFiles: [...moduleFilesByName.values()], diagnostics }
}

/**
 * The scanned module a relative import specifier names. The specifier may
 * write the source file's extension, the emitted one (`./a.js` for `a.ts`),
 * none, or a directory that holds an `index` file.
 * @param moduleNamesByFilePath - the scanned files' module names, by absolute `/`-separated path.
 * @param importingFilePath - the file that holds the import.
 * @param specifier - the specifier as written.
 * @returns the module name, or `''` when the specifier is not relative or names no scanned file.
 */
export function tsModuleNameOfSpecifier(moduleNamesByFilePath: ReadonlyMap<string, string>, importingFilePath: string, specifier: string): string {
  if (!/^\.\.?(\/|$)/.test(specifier)) return ''
  const writtenPath = path.posix.resolve(path.posix.dirname(importingFilePath), specifier)
  const writtenExtension = path.posix.extname(writtenPath)
  const candidates = [
    writtenPath,
    ...(SOURCE_EXTENSIONS_OF_WRITTEN[writtenExtension] ?? []).map(extension => writtenPath.slice(0, -writtenExtension.length) + extension),
    ...TS_CODE_FILE_EXTENSIONS.map(extension => writtenPath + extension),
    ...TS_CODE_FILE_EXTENSIONS.map(extension => `${writtenPath}/index${extension}`),
  ]
  for (const candidate of candidates) {
    const moduleName = moduleNamesByFilePath.get(candidate)
    if (moduleName !== undefined) return moduleName
  }
  return ''
}
