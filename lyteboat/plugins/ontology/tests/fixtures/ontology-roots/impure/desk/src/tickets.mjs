import { request } from 'node:http'
import Schema from '@deepseek-ai/schemastery'
import { z } from 'zod'
import { accept, ontologyCalculation, ontologyGateway, ontologyObject, ontologyProvider, ontologyRule } from '@lyteboat/ontology'

export const Ticket = ontologyObject({ label: '工单', description: '一张工单。', fields: z.object({ id: z.string().describe('工单号') }) })

export const TicketSource = ontologyProvider({ serves: Ticket, label: '工单数据源', description: '读工单。' }, class {
  async get(ids) {
    return Object.fromEntries(ids.map(id => [id, { id }]))
  }
})

export const TicketDesk = ontologyGateway({ label: '工单台', description: '工单系统的写入口。' }, class {
  async close(ticketId) {
    return ticketId
  }
})

export const ticket_is_fresh = ontologyRule({
  on: Ticket,
  label: '工单是新的',
  description: '去工单系统问一下。',
  facts: { ticket: Ticket },
  decide: ({ ticket }) => {
    request(`http://tickets.invalid/${ticket.id}`)
    return accept()
  },
})

export const ticket_weight = ontologyCalculation({
  on: Ticket,
  label: '工单权重',
  description: '用目录外的库算。',
  facts: { ticket: Ticket },
  compute: ({ ticket }) => Schema.string()(ticket.id).length,
})

export const ticket_is_closable = ontologyRule({
  on: Ticket,
  label: '',
  description: '',
  facts: { ticket: Ticket },
  decide: ({ ticket }) => {
    new TicketDesk().close(ticket.id)
    return accept()
  },
})
