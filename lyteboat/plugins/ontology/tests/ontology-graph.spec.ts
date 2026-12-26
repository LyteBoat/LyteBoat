/**
 * The graph built from a registry, and what reads it: the domain catalog, the
 * search, the discover runner, and the impact along business relations. The
 * code graph is empty here; what the code graph adds is covered with the
 * compiler.
 */
import { expect, test } from 'vitest'
import { OntologyRegistry } from '@lyteboat/ontology'
import type { OntologyGraph } from '@lyteboat/ontology'
import { TsCodeGraph } from '@lyteboat/ontology/code-graph'
import { OntologyDiscoverRunner } from '../src/ontology-discover-runner.ts'
import { renderOntologyDomainCatalog } from '../src/ontology-domain-catalog.ts'
import { buildOntologyGraph } from '../src/ontology-graph-builder.ts'
import { ontologyImpact, searchOntologyNodes } from '../src/ontology-graph-search.ts'
import {
  AUDIT_SAMPLE_RATE, Book, BookSource, LibraryDesk, Loan, loan_not_overdue, loan_owned_by_actor, LoanSource, MAX_LOAN_DAYS,
  overdue_days, overdue_fine, RenewLoan, Shelf, shelf_is_tidy,
} from './fixtures/library-declarations.ts'

/** The fixture's exports in the order the file declares them: a module namespace would list them alphabetically. */
const LIBRARY_EXPORTS = {
  Loan, Book, Shelf, MAX_LOAN_DAYS, AUDIT_SAMPLE_RATE, loan_owned_by_actor, overdue_days, overdue_fine,
  loan_not_overdue, shelf_is_tidy, LibraryDesk, RenewLoan, LoanSource, BookSource,
}

function libraryGraph(): { registry: OntologyRegistry; graph: OntologyGraph } {
  const registry = new OntologyRegistry()
  registry.registerModule('library', 'library.src.declarations', LIBRARY_EXPORTS)
  const graph = buildOntologyGraph({
    registry,
    codeGraph: new TsCodeGraph({ nodes: [], edges: [] }),
    root: '/ontology',
    versionId: 'v1',
    domains: [{ name: 'library', label: '图书馆', description: '借书、续借和逾期。' }],
    moduleFiles: new Map([['library.src.declarations', 'library/src/declarations.ts']]),
  })
  return { registry, graph }
}

test('the graph has a node per asset and per link, and an edge per declared relation', () => {
  const { graph } = libraryGraph()
  expect(graph.nodes.map(node => `${node.kind} ${node.nodeId}`)).toEqual([
    'object library.Loan', 'link library.Loan.book', 'object library.Book', 'link library.Book.loans', 'object library.Shelf',
    'business_dictionary library.MAX_LOAN_DAYS', 'business_dictionary library.AUDIT_SAMPLE_RATE',
    'rule library.loan_owned_by_actor', 'calculation library.overdue_days', 'calculation library.overdue_fine', 'rule library.loan_not_overdue', 'rule library.shelf_is_tidy',
    'gateway library.LibraryDesk', 'action library.RenewLoan', 'provider library.LoanSource', 'provider library.BookSource',
  ])
  const edgesFrom = (nodeId: string): string[] => graph.outgoingEdges(nodeId).map(edge => `${edge.kind} ${edge.targetId}`)
  expect(edgesFrom('library.Loan')).toEqual(['has_link library.Loan.book'])
  expect(edgesFrom('library.Loan.book')).toEqual(['links_to library.Book'])
  expect(edgesFrom('library.overdue_fine')).toEqual(['applies_to library.Loan', 'reads library.overdue_days'])
  expect(edgesFrom('library.RenewLoan')).toEqual(['applies_to library.Loan', 'requires library.loan_not_overdue', 'reads library.Loan', 'submits_to library.LibraryDesk', 'reads library.Book'])
  expect(edgesFrom('library.BookSource')).toEqual(['serves library.Book'])
  expect(graph.node('library.Loan')).toMatchObject({ filePath: 'library/src/declarations.ts', codeNodeId: '', label: '借阅', aliases: ['借书记录'] })
})

test('a node says what the model may not see, what is judged by itself, and what can be found by name', () => {
  const { graph } = libraryGraph()
  const detailOf = (nodeId: string) => graph.node(nodeId)?.detail
  expect(detailOf('library.Book')).toMatchObject({ id_label: '书号', findable: true })
  expect(detailOf('library.Loan')).not.toHaveProperty('findable')
  expect(detailOf('library.Shelf')).toMatchObject({ internal: true })
  // An entry on an internal object is internal with it.
  expect(detailOf('library.shelf_is_tidy')).toMatchObject({ internal: true })
  expect(detailOf('library.loan_owned_by_actor')).toMatchObject({ guard: true, facts: [{ name: 'loan', kind: 'subject', ref_id: 'library.Loan' }, { name: 'actor', kind: 'actor', ref_id: '' }] })
  expect(detailOf('library.MAX_LOAN_DAYS')).toEqual({ value: 30, unit: '天', bounds: [1, 60] })
  expect(detailOf('library.RenewLoan')).toMatchObject({ confirm: true })
  // A rule's inputs are merged from what it reads: the fine's params reach neither rule here, and the calculation lists its own.
  expect(detailOf('library.overdue_fine')?.['inputs']).toMatchObject([{ name: 'daily_rate', type: 'number', required: true }, { name: 'currency', choices: ['CNY', 'USD'], required: false }])
})

test('the catalog lists a domain by object, with the inputs a call gives, and leaves internal nodes and business dictionary entries out', () => {
  const { graph } = libraryGraph()
  expect(renderOntologyDomainCatalog(graph, ['library'])).toBe([
    '【图书馆 library】借书、续借和逾期。',
    '对象 library.Loan 借阅（别名：借书记录）：一次借书。subject_id 填借阅号',
    '  关系 book → 图书',
    '  动作 library.RenewLoan 续借（别名：延期）：把一次借阅再延一个借期。输入：days（续几天，整数）、also（一起续的书，填书号，多个，可选）、note（可选）（提交前要用户确认）',
    '  规则 library.loan_owned_by_actor 只能看自己的借阅：借阅的读者要和登录用户对得上。（读和办之前自动判）',
    '  规则 library.loan_not_overdue 没有逾期：逾期的借阅不能续借。',
    '  计算 library.overdue_days 逾期天数（别名：超期几天）：已借天数减去最长借期，不到零算零。',
    '  计算 library.overdue_fine 逾期罚款：逾期一天按日费率收一次。输入：daily_rate（每天的罚款，小数）、currency（币种，CNY 或 USD，可选）',
    '对象 library.Book 图书：馆里的一本书。subject_id 填书号（不知道编号时可以用 find 按名称找）',
    '  关系 loans → 借阅（多个）',
  ].join('\n'))
})

test('the catalog refuses a domain the graph does not have', () => {
  expect(() => renderOntologyDomainCatalog(libraryGraph().graph, ['library', 'order'])).toThrow('图上没有领域 order，图上的领域有：library')
})

test('a search ranks an exact name, then a mentioned name, then a part of a name, then words of the text', () => {
  const { graph } = libraryGraph()
  const found = (query: string, includeInternal = true): string[] => searchOntologyNodes(graph, query, { includeInternal }).map(hit => `${hit.match} ${hit.node.nodeId} ${hit.matchedText}`)
  expect(found('续借')).toEqual(['0 library.RenewLoan 续借', '3 library.loan_not_overdue 续借'])
  expect(found('我想延期这本书')).toEqual(['1 library.RenewLoan 延期'])
  expect(found('逾期')).toEqual(['2 library.loan_not_overdue 没有逾期', '2 library.overdue_days 逾期天数', '2 library.overdue_fine 逾期罚款'])
  expect(found('罚款 费率')).toEqual(['3 library.overdue_fine 罚款 费率'])
  expect(found('架子 月亮')).toEqual(['4 library.Shelf 架子'])
  expect(found('架子 月亮', false)).toEqual([])
  expect(found('  ')).toEqual([])
  // An English alias matches as a whole word only.
  expect(found('book_overdue')).toEqual([])
})

test('the discover runner searches the declared domains only and says what to do without a hit', () => {
  const { graph } = libraryGraph()
  const runner = new OntologyDiscoverRunner(graph, ['library'], true)
  expect(runner.search('借期上限')).toEqual({
    query: '借期上限',
    hits: [{ node: { node_id: 'library.MAX_LOAN_DAYS', kind: 'business_dictionary', label: '最长借期', description: '' }, aliases: ['借期上限'], match: 'exact_name', matched_text: '借期上限' }],
    knowledge_sources: [],
    reason: '',
    next: '',
  })
  expect(runner.search('抽查比例')).toMatchObject({ hits: [], next: '没有原样命中。从系统提示词的目录里按意思挑。' })
  expect(runner.search('续借', { kinds: ['recipe'] })).toMatchObject({ hits: [], reason: '不认识的种类：recipe。可以用的种类：action、business_dictionary、calculation、gateway、link、object、provider、rule' })
  expect(runner.search('续借', { limit: 0 })).toMatchObject({ hits: [], reason: 'limit 至少是 1，给的是 0' })
  expect(() => new OntologyDiscoverRunner(graph, ['order'])).toThrow('不认识的领域：order。可以用的领域：library')
})

test('a change touches what points at the node, layer by layer, and a provider touches what reads its object', () => {
  const { graph } = libraryGraph()
  const routes = (nodeId: string): string[] => ontologyImpact(graph, nodeId).routes.map(route => `${route.depth} ${route.nodeId} via ${route.viaId}`)
  expect(routes('library.MAX_LOAN_DAYS')).toEqual([
    '1 library.overdue_days via library.MAX_LOAN_DAYS',
    '2 library.overdue_fine via library.overdue_days',
    '2 library.loan_not_overdue via library.overdue_days',
    '3 library.RenewLoan via library.loan_not_overdue',
  ])
  expect(routes('library.BookSource')).toEqual(['1 library.Book via library.BookSource', '2 library.Loan.book via library.Book', '2 library.RenewLoan via library.Book'])
  expect(ontologyImpact(graph, 'library.nothing')).toEqual({ nodes: [], codeNodes: [], truncated: false, routes: [] })
})
