import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { onTestFinished } from 'vitest'
import type { TsCodeEdgeKind, TsCodeGraph } from '../src/code-graph/index.ts'

/** Write source files into a scratch root that is removed when the test finishes. */
export function writeTsCodeFiles(files: Record<string, string | Uint8Array>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'ts-code-graph-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  for (const [relativePath, source] of Object.entries(files)) {
    const filePath = path.join(root, relativePath)
    mkdirSync(path.dirname(filePath), { recursive: true })
    writeFileSync(filePath, source)
  }
  return root
}

/** The graph's edges of one kind, as `source -> target`, sorted. */
export function tsCodeEdgesOfKind(graph: TsCodeGraph, kind: TsCodeEdgeKind): string[] {
  return graph.edges.filter(edge => edge.kind === kind).map(edge => `${edge.sourceId} -> ${edge.targetId}`).sort()
}
