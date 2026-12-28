/**
 * The build entry of a code graph: scan the roots, parse each file with the
 * TypeScript compiler's parser, extract it, and resolve the references among
 * the files. The too-deep message is the reference implementation's text,
 * kept verbatim so both report alike.
 * @module @lyteboat/ontology/code-graph/ts-code-graph-builder
 */

import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { extractTsModule } from './ts-code-extraction.ts'
import type { TsModuleExtraction } from './ts-code-extraction.ts'
import { TsCodeGraph } from './ts-code-graph.ts'
import type { TsCodeDiagnostic } from './ts-code-graph.ts'
import { discoverTsModuleFiles, tsModuleNameOfSpecifier } from './ts-module-naming.ts'
import type { TsModuleFile } from './ts-module-naming.ts'
import { resolveTsReferences } from './ts-reference-resolution.ts'

const PARSE_OPTIONS: ts.CompilerOptions = { allowJs: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function syntaxDiagnosticOf(filePath: string, sourceText: string): TsCodeDiagnostic | undefined {
  // The parser keeps going past a syntax error and its public tree does not say so; a transpile reports the error.
  const first = ts.transpileModule(sourceText, { fileName: filePath, reportDiagnostics: true, compilerOptions: PARSE_OPTIONS }).diagnostics?.[0]
  if (first === undefined) return undefined
  const line = first.file === undefined || first.start === undefined ? 0 : first.file.getLineAndCharacterOfPosition(first.start).line + 1
  return { filePath, line, message: ts.flattenDiagnosticMessageText(first.messageText, '\n') }
}

type TsModuleOutcome = { kind: 'extracted', extraction: TsModuleExtraction } | { kind: 'skipped', diagnostic: TsCodeDiagnostic }

function extractOrDiagnose(moduleFile: TsModuleFile, moduleNamesByFilePath: ReadonlyMap<string, string>): TsModuleOutcome {
  const { filePath } = moduleFile
  try {
    const sourceText = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(filePath))
    const syntaxDiagnostic = syntaxDiagnosticOf(filePath, sourceText)
    if (syntaxDiagnostic !== undefined) return { kind: 'skipped', diagnostic: syntaxDiagnostic }
    const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.ESNext, true)
    return { kind: 'extracted', extraction: extractTsModule(moduleFile, sourceFile, specifier => tsModuleNameOfSpecifier(moduleNamesByFilePath, filePath, specifier)) }
  } catch (error) {
    // A chain of hundreds of calls or operands overflows the stack while the tree is parsed or walked.
    return { kind: 'skipped', diagnostic: { filePath, line: 0, message: error instanceof RangeError ? '表达式嵌套太深' : messageOf(error) } }
  }
}

/**
 * Scan the TypeScript and JavaScript files under the roots. Files are
 * processed in path order, so one input gives one graph. A file that cannot
 * be read, decoded, or parsed becomes a diagnostic and stays out; the others
 * are processed.
 * @param roots - absolute directories; a module's name is its path relative to its root.
 * @returns the graph.
 * @throws when a root is not a directory.
 */
export function buildTsCodeGraph(roots: readonly string[]): TsCodeGraph {
  const { moduleFiles, diagnostics } = discoverTsModuleFiles(roots)
  const moduleNamesByFilePath = new Map(moduleFiles.map(moduleFile => [moduleFile.filePath, moduleFile.moduleName]))
  const extractions = new Map<string, TsModuleExtraction>()
  for (const moduleFile of moduleFiles) {
    const outcome = extractOrDiagnose(moduleFile, moduleNamesByFilePath)
    if (outcome.kind === 'extracted') extractions.set(moduleFile.moduleName, outcome.extraction)
    else diagnostics.push(outcome.diagnostic)
  }
  const { edges, unresolvedReferences } = resolveTsReferences(extractions)
  return new TsCodeGraph({
    nodes: [...extractions.values()].flatMap(extraction => [...extraction.nodes.values()]),
    edges: [...[...extractions.values()].flatMap(extraction => [...extraction.containsEdges.values()]), ...edges],
    unresolvedReferences,
    diagnostics,
  })
}
