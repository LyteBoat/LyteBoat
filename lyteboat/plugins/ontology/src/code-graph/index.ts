/**
 * The code graph of a domain's TypeScript sources: symbols extracted with the
 * TypeScript compiler's parser, and imports, calls, references, and
 * inheritance resolved among them. The compiler builds one per compilation;
 * the checks walk it to tell what a rule's code reaches, and the impact query
 * walks it backwards.
 * @module @lyteboat/ontology/code-graph
 */

export { TS_CODE_CALL_EDGE_KINDS, TsCodeGraph } from './ts-code-graph.ts'
export type { TsCodeDiagnostic, TsCodeEdge, TsCodeEdgeKind, TsCodeGraphContent, TsCodeNode, TsCodeNodeKind, TsCodeUnresolvedReference } from './ts-code-graph.ts'
export { buildTsCodeGraph } from './ts-code-graph-builder.ts'
export { DEFAULT_TS_CODE_IMPACT_DEPTH, DEFAULT_TS_CODE_IMPACT_MAX_NODES, findTsCodeCallees, findTsCodeCoveringTests, tsCodeImpactRadius } from './ts-code-graph-queries.ts'
export type { TsCodeImpact, TsCodeNeighbor } from './ts-code-graph-queries.ts'
export { TS_CODE_FILE_EXTENSIONS, TS_CODE_SKIPPED_DIRECTORIES, tsModuleNameOf } from './ts-module-naming.ts'
export { TS_CODE_GLOBAL_SPECIFIER, TS_CODE_NETWORK_GLOBALS } from './ts-reference-resolution.ts'
