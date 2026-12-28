import { z } from 'zod'
import {
  accept,
  ontologyAction,
  ontologyActor,
  ontologyBusinessDictionary,
  ontologyCalculation,
  ontologyGateway,
  ontologyIdempotencyKey,
  ontologyObject,
  ontologyProvider,
  ontologyRule,
  reject,
} from '@lyteboat/ontology'

export const Loan = ontologyObject({
  label: '借阅',
  description: '一次借书。',
  idLabel: '借阅号',
  fields: z.object({ id: z.string().describe('借阅号'), reader_id: z.string().describe('读者'), days: z.int().describe('已借天数') }),
})

export const MAX_LOAN_DAYS = ontologyBusinessDictionary(30, { label: '最长借期', unit: '天', bounds: [1, 60] })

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
  description: '已借天数减去最长借期，不到零算零。',
  facts: { loan: Loan, max_loan_days: MAX_LOAN_DAYS },
  compute: ({ loan, max_loan_days: maxLoanDays }) => Math.max(loan.days - maxLoanDays, 0),
})

export const loan_not_overdue = ontologyRule({
  on: Loan,
  label: '没有逾期',
  description: '逾期的借阅不能续借。',
  facts: { overdue_days },
  decide: ({ overdue_days: overdueDays }) => (overdueDays > 0 ? reject(`已逾期 ${overdueDays} 天`) : accept()),
})

export const LibraryDesk = ontologyGateway({ label: '借阅台', description: '图书馆借阅系统的写入口。' }, class {
  async renew(loanId, idempotencyKey) {
    return `RENEW-${loanId}-${idempotencyKey}`
  }
})

export const RenewLoan = ontologyAction({
  on: Loan,
  label: '续借',
  description: '把一次借阅再延一个借期。',
  requires: [loan_not_overdue],
  confirm: true,
  fields: z.strictObject({ days: z.int().describe('续几天') }),
  facts: { loan: Loan, desk: LibraryDesk, key: ontologyIdempotencyKey },
  submit: async (_fields, { loan, desk, key }) => ({ ref: await desk.renew(loan.id, key), summary: `借阅 ${loan.id} 已续借` }),
})

export const LoanSource = ontologyProvider({ serves: Loan, label: '借阅数据源', description: '从借阅系统读借阅。' }, class {
  async get(ids) {
    return Object.fromEntries(ids.map(id => [id, { id, reader_id: 'u1', days: id === 'L-LATE' ? 35 : 10 }]))
  }
})
