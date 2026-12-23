/**
 * The row above the dock's input: the request context the messages carry,
 * one of the agent's eval cases' or a JSON object typed by hand.
 * @module @lyteboat/studio-web/client/studio-chat-request-context
 */

import type { StudioChatContextChoice, StudioChatProfile } from './studio-chat-messages.ts'

/**
 * @param awaiting - the profiles are being read, and the messages would carry one of them.
 * @param error - why the typed context cannot be sent.
 */
export function StudioChatRequestContext({ profiles, awaiting, choice, typed, error, onChoice, onTyped }: {
  profiles: readonly StudioChatProfile[]
  awaiting: boolean
  choice: StudioChatContextChoice
  typed: string
  error: string | undefined
  onChoice(choice: StudioChatContextChoice): void
  onTyped(typed: string): void
}) {
  const shown = choice ?? (profiles.length === 0 ? 'none' : 0)
  return (
    <div className="studio-dock-context">
      <label className="studio-dock-context-pick">
        <span>请求上下文</span>
        <select
          onChange={(event) => {
            const { value } = event.target
            onChoice(value === 'none' || value === 'typed' ? value : Number(value))
          }}
          value={awaiting ? 'awaiting' : String(shown)}
        >
          {awaiting && <option disabled value="awaiting">载入中…</option>}
          {profiles.map((profile, index) => <option key={profile.label} value={String(index)}>{profile.label}</option>)}
          <option value="none">不带</option>
          <option value="typed">手填 JSON</option>
        </select>
      </label>
      {shown === 'typed' && (
        <textarea aria-invalid={error !== undefined} aria-label="手填请求上下文" className="studio-dock-context-input" onChange={event => onTyped(event.target.value)} placeholder={'{"customer": "…"}'} rows={2} spellCheck={false} value={typed} />
      )}
      {error !== undefined && <p className="studio-dock-context-error" role="alert">{error}</p>}
    </div>
  )
}
