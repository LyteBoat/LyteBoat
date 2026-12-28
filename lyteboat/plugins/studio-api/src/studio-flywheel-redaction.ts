/**
 * What the Studio takes out of text before an eval case leaves it: each
 * configured format is replaced by its placeholder, in the configured order,
 * on every case draft the API answers and on every text of a case before its
 * file is written. The formats are the deployment's (`flywheelRedactions`);
 * the defaults are an email address, an 18-character id number, an account
 * number, and an 11-digit mobile number, in that order, so a digit run inside
 * an address is not taken for an account and the longer number is tried
 * before the shorter. A digit is an ASCII or a fullwidth one. An account
 * number is a run of 12 or more digits, or 15 or more digits written in
 * groups with one space or hyphen between them; a mobile number may be
 * grouped the same way. Fewer than 15 digits in groups stay: they are far
 * more often years, amounts, or codes in a list than an account. A format
 * that does not compile fails at load, and so does a placeholder a format
 * would match.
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

/** A digit as people type it: ASCII, or fullwidth as an input method writes it. */
const DIGIT = '[0-9０-９]'

/** One space or hyphen between two groups of an account number, with at least four digits before it and three after. */
const ACCOUNT_GROUP_BREAK = `(?<=${DIGIT}{4})[ -](?=${DIGIT}{3})`

/**
 * An account number: 15 or more digits that may be written in groups (the
 * shortest card number has 15), or 12 or more digits in one run. Three or
 * four short numbers in a row (years, amounts, codes) have fewer than 15
 * digits and are left alone; four four-digit numbers in a row are taken,
 * since that is how a 16-digit card number is written.
 */
const ACCOUNT_NUMBER = `(?<!${DIGIT})(?:${DIGIT}(?:(?:${ACCOUNT_GROUP_BREAK})?${DIGIT}){14,}|${DIGIT}{12,})(?!${DIGIT})`

/**
 * The formats redacted when a deployment configures none. Each pattern is
 * fenced, so it does not match inside a longer run, and each takes a number
 * of steps that grows with the text's length and no faster.
 */
export const STUDIO_FLYWHEEL_DEFAULT_REDACTIONS: readonly StudioFlywheelRedactionRule[] = [
  { name: 'email', pattern: '(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+[@＠][A-Za-z0-9.-]+\\.[A-Za-z]{2,}(?![A-Za-z0-9])', placeholder: '{{EMAIL}}' },
  { name: 'id_card', pattern: `(?<!${DIGIT})${DIGIT}{17}(?:${DIGIT}|[XxＸｘ])(?!${DIGIT})`, placeholder: '{{ID_CARD}}' },
  { name: 'account_no', pattern: ACCOUNT_NUMBER, placeholder: '{{ACCOUNT_NO}}' },
  { name: 'phone', pattern: `(?<!${DIGIT})[1１][3-9３-９]${DIGIT}[ -]?${DIGIT}{4}[ -]?${DIGIT}{4}(?!${DIGIT})`, placeholder: '{{PHONE}}' },
]

/**
 * @param rules - the configured formats, in order.
 * @returns the formats, compiled.
 * @throws naming the format, when one has no name or no placeholder, a name repeats, a pattern does not compile or matches the empty text, or a placeholder is matched by a format, its own included.
 */
export function compileStudioFlywheelRedactions(rules: readonly StudioFlywheelRedactionRule[]): StudioFlywheelRedactions {
  const names = new Set<string>()
  const redactions = rules.map(({ name, pattern, placeholder }) => {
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
  for (const { name, placeholder } of redactions) {
    const [matchedBy] = Object.keys(redactStudioFlywheelText(placeholder, redactions).counts)
    if (matchedBy !== undefined) {
      throw new Error(`studio-api: flywheelRedactions: the placeholder ${JSON.stringify(placeholder)} of ${JSON.stringify(name)} is matched by the pattern of ${JSON.stringify(matchedBy)}, so a redacted text would be redacted again`)
    }
  }
  return redactions
}

/**
 * @param rules - the configured formats.
 * @returns the names of the default formats the list leaves out: a configured list replaces the defaults, so those formats are no longer redacted.
 */
export function studioFlywheelDefaultRedactionsLeftOut(rules: readonly StudioFlywheelRedactionRule[]): string[] {
  const configured = new Set(rules.map(rule => rule.name))
  return STUDIO_FLYWHEEL_DEFAULT_REDACTIONS.map(rule => rule.name).filter(name => !configured.has(name))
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
