// The desk agent's standing scope, as its rows would build it: two skills, and
// no model of its own in agent.yml.
export const name = 'desk'
export const inject = ['skills']

export function apply(ctx) {
  ctx.skills.register({ name: 'order-status', description: 'say where an order is', content: 'BODY-ORDER', source: 'custom' })
  ctx.skills.register({ name: 'returns-help', description: 'explain how to return an item', content: 'BODY-RETURNS', source: 'custom' })
}
