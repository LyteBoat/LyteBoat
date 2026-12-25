/**
 * lyteboat adaptation: upstream imports `toPiContext` from the pi-ai adapter's
 * source (`@deepseek-ai/dsh-llm-pi-ai/src/context.ts`), which the published
 * package does not ship. The admission spec inspects the single system prompt
 * slot and the user-role messages, so this stand-in derives exactly those
 * facts from the harness request the way the adapter does on a model without
 * mid-conversation system messages: a later system message becomes a user
 * message wrapped in `<system-reminder>`.
 */
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'

interface PiContextView {
  systemPrompt: string | undefined
  messages: { role: string; content: unknown; timestamp?: number }[]
}

function textOf(content: unknown, separator = ''): unknown {
  if (!Array.isArray(content)) return content
  return content
    .map(block => (block as { type: string; text?: string }).type === 'text' ? (block as { text: string }).text : '')
    .join(separator)
}

export function toPiContext(options: GenerateOptions): PiContextView {
  const [first, ...rest] = options.messages
  const leadingSystem = first !== undefined && first.role === 'system' ? first : undefined
  const remaining = leadingSystem === undefined ? options.messages : rest
  return {
    systemPrompt: leadingSystem === undefined ? undefined : String(textOf(leadingSystem.content)),
    messages: remaining.map((message) => {
      if (message.role !== 'system') return { role: message.role, content: textOf(message.content) }
      const reminder = String(textOf(message.content, '\n\n')).trim().replaceAll('</system-reminder>', '<\\/system-reminder>')
      return { role: 'user', content: `<system-reminder>\n${reminder}\n</system-reminder>`, timestamp: 0 }
    }),
  }
}
