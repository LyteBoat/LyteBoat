// The desk agent's skills, registered the way a third-party row would.
export const name = 'desk-skills'
export const inject = ['skills']

export function apply(ctx) {
  ctx.skills.register({ name: 'order-status', description: 'say where an order is', content: 'BODY-ORDER', source: 'custom' })
  ctx.skills.register({ name: 'returns-help', description: 'explain how to return an item', content: 'BODY-RETURNS', source: 'custom' })
}
