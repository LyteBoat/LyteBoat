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
  ontologyOptional,
  ontologyProvider,
  OntologyRegistry,
  ontologyRule,
  OntologySubmitRefused,
  reject,
} from '@lyteboat/ontology'
import type { OntologyReceipt } from '@lyteboat/ontology'

const memberFields = z.object({ id: z.string(), name: z.string() })
const loanFields = z.object({ id: z.string(), overdue_days: z.int() })
const cardFields = z.object({ id: z.string(), active: z.boolean() })
type MemberFields = z.infer<typeof memberFields>
type LoanFields = z.infer<typeof loanFields>
type CardFields = z.infer<typeof cardFields>

/** What a test changes between calls: the members and loans the provider serves, and how the lending desk answers. */
export interface LibraryDomain {
  readonly registry: OntologyRegistry
  readonly providers: readonly object[]
  readonly gateways: ReadonlyMap<string, unknown>
  /** M-1 has two loans, one three days overdue; M-2 has none; M-3's loans cannot be fetched. */
  readonly members: Map<string, MemberFields>
  readonly loans: Map<string, LoanFields[]>
  readonly desk: {
    readonly calls: [memberId: string, bookId: string, idempotencyKey: string][]
    readonly deposits: [room: string, row: number, note: string][]
    raises: Error | undefined
    /** The provider throws on every read while this is set. */
    isSourceBroken: boolean
  }
}

/**
 * A library's lending domain, declared anew on every call so tests share nothing.
 * @returns the registry with the domain registered, the provider and gateway instances, and the data a test changes.
 */
export function createLibraryDomain(): LibraryDomain {
  const members = new Map<string, MemberFields>([['M-1', { id: 'M-1', name: '甲' }], ['M-2', { id: 'M-2', name: '乙' }], ['M-3', { id: 'M-3', name: '丙' }]])
  const loans = new Map<string, LoanFields[]>([['M-1', [{ id: 'L-1', overdue_days: 3 }, { id: 'L-2', overdue_days: 0 }]], ['M-2', []]])
  const desk: LibraryDomain['desk'] = { calls: [], deposits: [], raises: undefined, isSourceBroken: false }

  const Loan = ontologyObject({ label: '借阅', description: '一次借书。', public: true, fields: loanFields })
  const Card = ontologyObject({ label: '借书证', description: '读者的借书证。', public: true, fields: cardFields })
  const Member = ontologyObject({
    label: '读者',
    aliases: ['会员'],
    description: '在图书馆登记过的读者。',
    public: true,
    fields: memberFields,
    links: { loans: ontologyLink<LoanFields>(() => Loan, { many: true }), card: ontologyLink<CardFields>(() => Card) },
  })
  const LOAN_LIMIT = ontologyBusinessDictionary(5, { label: '最多在借本数', unit: '本' })

  const overdue_days_total = ontologyCalculation({
    on: Member,
    label: '逾期天数合计',
    description: '读者名下各笔借阅的逾期天数加起来。',
    facts: { loans: Member.links.loans },
    compute: ({ loans: memberLoans }) => memberLoans.reduce((total, loan) => total + loan.overdue_days, 0),
  })
  const no_overdue_loan = ontologyRule({
    on: Member,
    label: '没有逾期',
    description: '有逾期没还的书就不能再借。',
    facts: { overdue_days_total },
    decide: ({ overdue_days_total: overdueDays }) => (overdueDays === 0 ? accept('', { notice: '三十天内归还' }) : reject('有逾期')),
  })
  const within_loan_limit = ontologyRule({
    on: Member,
    label: '在借本数没到上限',
    description: '在借的书到了上限就不能再借。',
    facts: { loans: Member.links.loans, loan_limit: LOAN_LIMIT },
    decide: ({ loans: memberLoans, loan_limit: limit }) => (memberLoans.length >= limit ? reject('到上限了') : accept()),
  })
  const only_own_loans = ontologyRule({
    on: Member,
    label: '只能办自己的借阅',
    description: '读者只能办自己名下的借阅。',
    facts: { member: Member, actor: ontologyActor },
    decide: ({ member, actor }) => (actor.userId === member.id ? accept() : reject('只能办自己名下的借阅')),
  })

  const LendingDesk = ontologyGateway({ label: '借还书柜台', description: '借还书柜台的假写入口：记下每次调用，按测试的要求抛错。' }, class {
    async lend(memberId: string, bookId: string, idempotencyKey: string): Promise<string> {
      desk.calls.push([memberId, bookId, idempotencyKey])
      if (desk.raises !== undefined) throw desk.raises
      return `LEND-${desk.calls.length}`
    }
  })
  const MemberSource = ontologyProvider({ serves: Member, label: '读者数据源', description: '读者数据的只读来源。' }, class {
    async get(ids: readonly string[]): Promise<Record<string, MemberFields>> {
      if (desk.isSourceBroken) throw new TypeError('读者 M-2 的电话是 SECRET-PHONE')
      return Object.fromEntries(ids.flatMap(id => { const member = members.get(id); return member === undefined ? [] : [[id, member]] }))
    }

    async link_loans(subjects: readonly MemberFields[]): Promise<Record<string, LoanFields[]>> {
      return Object.fromEntries(subjects.flatMap(member => { const memberLoans = loans.get(member.id); return memberLoans === undefined ? [] : [[member.id, memberLoans]] }))
    }

    async link_card(): Promise<Record<string, CardFields | null>> {
      return {}
    }
  })

  const BorrowBook = ontologyAction({
    on: Member,
    label: '借书',
    description: '给读者借出一本书。',
    requires: [no_overdue_loan, within_loan_limit],
    fields: z.strictObject({ book_id: z.string().describe('书号') }),
    facts: { member: Member, desk: LendingDesk, key: ontologyIdempotencyKey },
    submit: async (fields, { member, desk: lendingDesk, key }) => ({ ref: await lendingDesk.lend(member.id, fields.book_id, key), summary: '已借出', changes: ['在借本数加一'] }),
  })
  const ReserveBook = ontologyAction({
    on: Member,
    label: '预约借书',
    description: '给读者预约一本书，要读者本人确认。',
    requires: [no_overdue_loan],
    confirm: true,
    fields: z.strictObject({ book_id: z.string().describe('书号') }),
    facts: { member: Member, desk: LendingDesk, key: ontologyIdempotencyKey },
    submit: async (fields, { member, desk: lendingDesk, key }) => ({ ref: await lendingDesk.lend(member.id, fields.book_id, key), summary: '已预约' }),
  })
  const StampCard = ontologyAction({
    on: Member,
    label: '盖章',
    description: '提交函数写错了，没有交回回执。',
    fields: z.strictObject({}),
    facts: { member: Member, desk: LendingDesk, key: ontologyIdempotencyKey },
    // A wrongly written submit function: it returns the desk's text where a receipt belongs.
    submit: async (_fields, { member, desk: lendingDesk, key }) => (await lendingDesk.lend(member.id, 'stamp', key)) as unknown as OntologyReceipt,
  })
  const DepositItem = ontologyAction({
    on: Member,
    label: '寄存物品',
    description: '读者寄存一件物品，要读者本人确认。',
    confirm: true,
    fields: z.strictObject({
      locker: z.object({ room: z.string().describe('哪一间'), row: z.int().default(1).describe('第几排') }).describe('柜子'),
      note: z.string().default('当天取').describe('备注'),
    }),
    facts: { desk: LendingDesk },
    submit: async (fields) => {
      desk.deposits.push([fields.locker.room, fields.locker.row, fields.note])
      return { ref: 'DEP-1', summary: '已寄存' }
    },
  })
  const RenewLoans = ontologyAction({
    on: Member,
    label: '续借',
    description: '读者续借自己名下的书，要本人确认。',
    requires: [only_own_loans],
    confirm: true,
    fields: z.strictObject({}),
    facts: { desk: LendingDesk, key: ontologyIdempotencyKey, actor: ontologyActor, card: ontologyOptional(Member.links.card) },
    submit: async (_fields, { desk: lendingDesk, key, actor, card }) => ({ ref: await lendingDesk.lend(actor.userId, card?.id ?? 'no-card', key), summary: '已续借' }),
  })

  const registry = new OntologyRegistry()
  registry.registerModule('library', 'library.objects', { Member, Loan, Card, LOAN_LIMIT })
  registry.registerModule('library', 'library.rules', { overdue_days_total, no_overdue_loan, within_loan_limit, only_own_loans })
  registry.registerModule('library', 'library.actions', { LendingDesk, MemberSource, BorrowBook, ReserveBook, StampCard, DepositItem, RenewLoans })
  return { registry, providers: [new MemberSource()], gateways: new Map([['library.LendingDesk', new LendingDesk()]]), members, loans, desk }
}

/** The refusal a business system answers with. */
export function bookAlreadyLent(): OntologySubmitRefused {
  return new OntologySubmitRefused('这本书已经借出')
}
