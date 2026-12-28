/**
 * What the Studio takes out of text before an eval case leaves it: each
 * configured format is replaced by its placeholder, in the configured order,
 * on every case draft the API answers and on every text of a case before its
 * file is written. The formats are the deployment's (`flywheelRedactions`);
 * the defaults are an email address, an 18-character id number, a run of 12
 * to 19 digits, and an 11-digit mobile number, in that order, so a digit run
 * inside an address is not taken for an account and the longer number is
 * tried before the shorter. A format that does not compile fails at load.
 * @module @lyteboat/studio-api/studio-flywheel-redaction
 */

/** One format as a deployment configures it. */
export interface StudioFlywheelRedactionRule {
  /** What the format is, for the counts and the refusals. */
  name: string
  /** A regular expression's source, compiled with the `u` flag; every match is replaced. */
  pattern: string
  /** What a match becomes. */
  placeholder: string
}

/** The formats as compiled, in the order they are applied. */
export type StudioFlywheelRedactions = readonly { name: string; pattern: RegExp; placeholder: string }[]

/** The formats redacted when a deployment configures none. Each pattern is fenced, so it does not match inside a longer run. */
export const STUDIO_FLYWHEEL_DEFAULT_REDACTIONS: readonly StudioFlywheelRedactionRule[] = [
  { name: 'email', pattern: '(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}(?![A-Za-z0-9])', placeholder: '{{EMAIL}}' },
  { name: 'id_card', pattern: '(?<!\\d)\\d{17}[\\dXx](?!\\d)', placeholder: '{{ID_CARD}}' },
  { name: 'account_no', pattern: '(?<!\\d)\\d{12,19}(?!\\d)', placeholder: '{{ACCOUNT_NO}}' },
  { name: 'phone', pattern: '(?<!\\d)1[3-9]\\d{9}(?!\\d)', placeholder: '{{PHONE}}' },
]

/**
 * @param rules - the configured formats, in order.
 * @returns the formats, compiled.
 * @throws naming the format, when one has no name or no placeholder, a name repeats, or a pattern does not compile or matches the empty text.
 */
export function compileStudioFlywheelRedactions(rules: readonly StudioFlywheelRedactionRule[]): StudioFlywheelRedactions {
  const names = new Set<string>()
  return rules.map(({ name, pattern, placeholder }) => {
    if (name === '' || placeholder === '') throw new Error(`studio-api: flywheelRedactions: a format needs a name and a placeholder (${JSON.stringify({ name, placeholder })})`)
    if (names.has(name)) throw new Error(`studio-api: flywheelRedactions: the name ${JSON.stringify(name)} is used twice`)
    names.add(name)
    let compiled: RegExp
    try {
      compiled = new RegExp(pattern, 'gu')
    } catch (error: unknown) {
      throw new Error(`studio-api: flywheelRedactions: the pattern of ${JSON.stringify(name)} does not compile: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    if (compiled.test('')) throw new Error(`studio-api: flywheelRedactions: the pattern of ${JSON.stringify(name)} matches the empty text, so it would redact everything`)
    return { name, pattern: compiled, placeholder }
  })
}

/**
 * @param text - a text.
 * @param redactions - the compiled formats.
 * @returns the text with every match of every format replaced by its placeholder, and how many matches each format that matched had, by name; a text that already holds placeholders comes back unchanged.
 */
export function redactStudioFlywheelText(text: string, redactions: StudioFlywheelRedactions): { text: string; counts: Record<string, number> } {
  const counts: Record<string, number> = {}
  let redacted = text
  for (const { name, pattern, placeholder } of redactions) {
    let matches = 0
    // A replacer, so a `$` in a configured placeholder is written as it stands.
    redacted = redacted.replace(pattern, () => {
      matches += 1
      return placeholder
    })
    if (matches > 0) counts[name] = matches
  }
  return { text: redacted, counts }
}
