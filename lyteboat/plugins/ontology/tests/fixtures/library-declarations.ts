/**
 * A small library domain declared in the test process: books, loans, a
 * guard rule, calculations, an action with a reference field, a provider with
 * `find`, a gateway, and business dictionary entries, one of them internal.
 */
import { z } from 'zod'
import {
  accept,
  ontologyAction,
  ontologyActor,
  ontologyBusinessDictionary,
  ontologyCalculation,
  ontologyGateway,
  ontologyIdempotencyKey,
  ontologyLink,
  ontologyObject,
  ontologyParams,
  ontologyProvider,
  ontologyRef,
  ontologyRule,
  reject,
} from '@lyteboat/ontology'
import type { OntologyLink, OntologyObjectType } from '@lyteboat/ontology'

const bookFields = z.object({ id: z.string().describe('书号'), title: z.string().describe('书名'), shelf_id: z.string().describe('库位') })
type BookFields = z.infer<typeof bookFields>
const loanFields = z.object({ id: z.string().describe('借阅号'), book_id: z.string().describe('书号'), reader_id: z.string().describe('读者'), days: z.int().describe('已借天数') })
type LoanFields = z.infer<typeof loanFields>
const shelfFields = z.object({ id: z.string().describe('库位号') })

export const Loan: OntologyObjectType<LoanFields, { book: OntologyLink<BookFields, false> }> = ontologyObject({
  label: '借阅',
  aliases: ['借书记录'],
  description: '一次借书。',
  idLabel: '借阅号',
  fields: loanFields,
  links: { book: ontologyLink<BookFields>(() => Book) },
})
export const Book = ontologyObject({
  label: '图书',
  description: '馆里的一本书',
  idLabel: '书号',
  public: true,
  fields: bookFields,
  links: { loans: ontologyLink<LoanFields>('Loan', { many: true }) },
})
export const Shelf = ontologyObject({ label: '库位', description: '书放在哪个架子上。', internal: true, fields: shelfFields })

export const MAX_LOAN_DAYS = ontologyBusinessDictionary(30, { label: '最长借期', unit: '天', bounds: [1, 60], aliases: ['借期上限'] })
export const AUDIT_SAMPLE_RATE = ontologyBusinessDictionary(0.1, { label: '抽查比例', internal: true })

export const loan_owned_by_actor = ontologyRule({
  on: Loan,
  label: '只能看自己的借阅',
  description: '借阅的读者要和登录用户对得上。',
  guard: true,
  facts: { loan: Loan, actor: ontologyActor },
  decide: ({ loan, actor }) => (loan.reader_id === actor.userId ? accept() : reject('不能看别人的借阅')),
})
export const overdue_days = ontologyCalculation({
  on: Loan,
  label: '逾期天数',
  aliases: ['超期几天'],
  description: '已借天数减去最长借期，不到零算零。',
  facts: { loan: Loan, max_loan_days: MAX_LOAN_DAYS },
  compute: ({ loan, max_loan_days: maxLoanDays }) => Math.max(loan.days - maxLoanDays, 0),
})
export const overdue_fine = ontologyCalculation({
  on: Loan,
  label: '逾期罚款',
  description: '逾期一天按日费率收一次。',
  facts: { overdue_days, params: ontologyParams(z.object({ daily_rate: z.number().describe('每天的罚款'), currency: z.enum(['CNY', 'USD']).default('CNY').describe('币种') })) },
  compute: ({ overdue_days: overdueDays, params }) => (typeof overdueDays === 'number' ? overdueDays * params.daily_rate : 0),
})
export const loan_not_overdue = ontologyRule({
  on: Loan,
  label: '没有逾期',
  description: '逾期的借阅不能续借。',
  facts: { overdue_days },
  decide: ({ overdue_days: overdueDays }) => (typeof overdueDays === 'number' && overdueDays > 0 ? reject(`已逾期 ${overdueDays} 天`) : accept()),
})
export const shelf_is_tidy = ontologyRule({ on: Shelf, label: '库位整齐', description: '库位上的书都在位。', facts: { shelf: Shelf }, decide: () => accept() })

export const LibraryDesk = ontologyGateway({ label: '借阅台', description: '图书馆借阅系统的写入口。' }, class {
  async renew(loanId: string, idempotencyKey: string): Promise<string> {
    return `RENEW-${loanId}-${idempotencyKey}`
  }
})
export const RenewLoan = ontologyAction({
  on: Loan,
  label: '续借',
  aliases: ['延期'],
  description: '把一次借阅再延一个借期。',
  requires: [loan_not_overdue],
  confirm: true,
  fields: z.strictObject({ days: z.int().describe('续几天'), also: z.array(ontologyRef(Book)).default([]).describe('一起续的书'), note: z.string().default('') }),
  facts: { loan: Loan, desk: LibraryDesk, key: ontologyIdempotencyKey },
  submit: async (_fields, { loan, desk, key }) => ({ ref: await desk.renew(loan.id, key), summary: `借阅 ${loan.id} 已续借` }),
})

export const LoanSource = ontologyProvider({ serves: Loan, label: '借阅数据源', description: '从借阅系统读借阅。' }, class {
  async get(ids: readonly string[]): Promise<Record<string, LoanFields>> {
    return Object.fromEntries(ids.map(id => [id, { id, book_id: 'B1', reader_id: 'u1', days: 35 }]))
  }

  async link_book(loans: readonly LoanFields[]): Promise<Record<string, BookFields | null>> {
    return Object.fromEntries(loans.map(loan => [loan.id, { id: loan.book_id, title: '三体', shelf_id: 'S1' }]))
  }
})
export const BookSource = ontologyProvider({ serves: Book, label: '图书数据源', description: '从馆藏目录读图书。' }, class {
  async get(ids: readonly string[]): Promise<Record<string, BookFields>> {
    return Object.fromEntries(ids.map(id => [id, { id, title: '三体', shelf_id: 'S1' }]))
  }

  async find(text: string): Promise<BookFields[]> {
    return [{ id: 'B1', title: text, shelf_id: 'S1' }]
  }

  async link_loans(books: readonly BookFields[]): Promise<Record<string, LoanFields[]>> {
    return Object.fromEntries(books.map(book => [book.id, []]))
  }
})
