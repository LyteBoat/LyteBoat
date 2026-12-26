/**
 * The order desk agent: the least an agent on the ontology needs, which is an
 * identity, the domains it names, and a skill. It has no tool of its own:
 * listing orders, reading one, and cancelling all go through the three
 * ontology tools the `order` domain gives it.
 * @module @lyteboat/agent-order-desk/agent
 */

import { lyteboatAgentDef } from '@lyteboat/agent-definition'

export default lyteboatAgentDef({
  agentId: 'order-desk',
  agentName: '订单助手',
  skillRouting: { mode: 'full' },
  ontology: { domains: ['order'] },
})
