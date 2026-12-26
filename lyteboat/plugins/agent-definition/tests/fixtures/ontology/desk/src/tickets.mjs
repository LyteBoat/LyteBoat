import { z } from 'zod'
import { ontologyObject, ontologyProvider } from '@lyteboat/ontology'

export const Ticket = ontologyObject({
  label: '工单',
  description: '一张工单。',
  idLabel: '工单号',
  public: true,
  fields: z.object({ id: z.string().describe('工单号'), title: z.string().describe('标题') }),
})

export const TicketSource = ontologyProvider({ serves: Ticket, label: '工单数据源', description: '读工单。' }, class {
  async get(ids) {
    return Object.fromEntries(ids.map(id => [id, { id, title: `工单 ${id}` }]))
  }
})
