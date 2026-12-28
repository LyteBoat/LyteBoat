/**
 * What the Studio takes out of an eval case's text: each default format, the
 * order they are tried in, the runs they leave alone, a format a deployment
 * adds, and the formats refused when they are compiled.
 */
import { describe, expect, test } from 'vitest'
import { STUDIO_FLYWHEEL_DEFAULT_REDACTIONS, compileStudioFlywheelRedactions, redactStudioFlywheelText } from '../src/studio-flywheel-redaction.ts'

const DEFAULTS = compileStudioFlywheelRedactions(STUDIO_FLYWHEEL_DEFAULT_REDACTIONS)

const redact = (text: string): { text: string; counts: Record<string, number> } => redactStudioFlywheelText(text, DEFAULTS)

describe('redactStudioFlywheelText', () => {
  test.each([
    ['an email address', 'write to pat.lee+work@mail.example.org please', 'write to {{EMAIL}} please', { email: 1 }],
    ['an 18-digit id number', 'id 110101199003074514 on file', 'id {{ID_CARD}} on file', { id_card: 1 }],
    ['an id number that ends in X', 'id 11010119900307451X on file', 'id {{ID_CARD}} on file', { id_card: 1 }],
    ['a 16-digit account number', 'account 6222020200012345 was charged', 'account {{ACCOUNT_NO}} was charged', { account_no: 1 }],
    ['an 11-digit mobile number', '我的手机号是13800138000，帮我查一下', '我的手机号是{{PHONE}}，帮我查一下', { phone: 1 }],
  ])('replaces %s with its placeholder and counts it', (_format, text, redacted, counts) => {
    expect(redact(text)).toEqual({ text: redacted, counts })
  })

  test('takes an address whole when its name holds a digit run, so the run is no account or phone number', () => {
    expect(redact('reach 13800138000@mail.example.org or 622202020001@mail.example.org')).toEqual({ text: 'reach {{EMAIL}} or {{EMAIL}}', counts: { email: 2 } })
  })

  test('takes a 19-digit run as one account number and leaves a 20-digit run alone', () => {
    expect(redact('card 6222020200012345678')).toEqual({ text: 'card {{ACCOUNT_NO}}', counts: { account_no: 1 } })
    expect(redact('trace 62220202000123456789')).toEqual({ text: 'trace 62220202000123456789', counts: {} })
  })

  test('leaves alone a run shorter than a mobile number, and eleven digits that start like no mobile number', () => {
    expect(redact('order 1380013800 and code 23800138000')).toEqual({ text: 'order 1380013800 and code 23800138000', counts: {} })
  })

  test('counts every match of every format in one text', () => {
    expect(redact('call 13800138000 or 13900139000, card 6222020200012345, mail a@b.example')).toEqual({
      text: 'call {{PHONE}} or {{PHONE}}, card {{ACCOUNT_NO}}, mail {{EMAIL}}',
      counts: { phone: 2, account_no: 1, email: 1 },
    })
  })

  test('changes nothing on a second pass over a text that already holds placeholders', () => {
    const once = redact('call 13800138000, card 6222020200012345, id 110101199003074514, mail a@b.example')

    expect(redact(once.text)).toEqual({ text: once.text, counts: {} })
  })

  test('applies a format a deployment adds, in the configured order, and writes its placeholder as it stands', () => {
    const configured = compileStudioFlywheelRedactions([{ name: 'member', pattern: 'M-\\d{6}', placeholder: '{{MEMBER$1}}' }, ...STUDIO_FLYWHEEL_DEFAULT_REDACTIONS])

    expect(redactStudioFlywheelText('member M-204857 called from 13800138000', configured)).toEqual({ text: 'member {{MEMBER$1}} called from {{PHONE}}', counts: { member: 1, phone: 1 } })
  })

  test('returns an empty text and no count for an empty text', () => {
    expect(redact('')).toEqual({ text: '', counts: {} })
  })
})

describe('compileStudioFlywheelRedactions', () => {
  test('refuses a pattern that does not compile, naming the format', () => {
    expect(() => compileStudioFlywheelRedactions([{ name: 'member', pattern: 'M-(\\d{6}', placeholder: '{{MEMBER}}' }])).toThrow(/flywheelRedactions: the pattern of "member" does not compile/u)
  })

  test('refuses a pattern that matches the empty text, a repeated name, and a format without a placeholder', () => {
    expect(() => compileStudioFlywheelRedactions([{ name: 'any', pattern: '\\d*', placeholder: '{{ANY}}' }])).toThrow(/matches the empty text/u)
    expect(() => compileStudioFlywheelRedactions([...STUDIO_FLYWHEEL_DEFAULT_REDACTIONS, { name: 'phone', pattern: '\\d{8}', placeholder: '{{LANDLINE}}' }])).toThrow(/the name "phone" is used twice/u)
    expect(() => compileStudioFlywheelRedactions([{ name: 'member', pattern: 'M-\\d{6}', placeholder: '' }])).toThrow(/needs a name and a placeholder/u)
  })
})
