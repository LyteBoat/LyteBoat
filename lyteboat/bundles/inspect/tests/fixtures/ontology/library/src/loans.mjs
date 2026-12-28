/** The loan object, its data provider, and the one rule that judges it. */
import { accept, ontologyObject, ontologyProvider, ontologyRule, reject } from '@lyteboat/ontology'
import { z } from 'zod'

const LOANS = [
  { id: 'L1', title: '海底两万里', renewals: 0 },
  { id: 'L2', title: '围城', renewals: 2 },
]

export const Loan = ontologyObject({
  label: '借阅',
  aliases: ['借的书'],
  description: '读者借走的一本书。',
  idLabel: '借阅号',
  fields: z.object({ id: z.string().describe('借阅号'), title: z.string().describe('书名'), renewals: z.int().describe('已续借次数') }),
})

export const DemoLoanSource = ontologyProvider({ serves: Loan, label: '借阅数据源', description: '按借阅号取借阅。' }, class {
  async get(ids) {
    return Object.fromEntries(LOANS.filter(loan => ids.includes(loan.id)).map(loan => [loan.id, loan]))
  }
})

export const loan_renewable = ontologyRule({
  on: Loan,
  label: '还能续借',
  aliases: ['续借'],
  description: '一本书最多续借两次。',
  facts: { loan: Loan },
  decide: ({ loan }) => (loan.renewals >= 2 ? reject('已经续借两次') : accept()),
})
