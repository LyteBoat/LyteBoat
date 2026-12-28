/**
 * What the Studio takes out of an eval case's text: each default format in
 * each way people write it, the order they are tried in, the runs they leave
 * alone (short numbers in a row among them), a format a deployment adds, the formats refused when they are
 * compiled, and the default formats a configured list leaves out.
 */
import { describe, expect, test } from 'vitest'
import { STUDIO_FLYWHEEL_DEFAULT_REDACTIONS, compileStudioFlywheelRedactions, redactStudioFlywheelText, studioFlywheelDefaultRedactionsLeftOut } from '../src/studio-flywheel-redaction.ts'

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

  test('takes a digit run of any length from twelve up as one account number', () => {
    expect(redact('card 6222020200012345678')).toEqual({ text: 'card {{ACCOUNT_NO}}', counts: { account_no: 1 } })
    expect(redact('trace 62220202000123456789')).toEqual({ text: 'trace {{ACCOUNT_NO}}', counts: { account_no: 1 } })
    expect(redact(`serial ${'1234567890'.repeat(4)} end`)).toEqual({ text: 'serial {{ACCOUNT_NO}} end', counts: { account_no: 1 } })
    expect(redact('ref 622202020001')).toEqual({ text: 'ref {{ACCOUNT_NO}}', counts: { account_no: 1 } })
  })

  test('takes fullwidth digits as digits in a mobile number, an account number, and an id number', () => {
    expect(redact('手机 １３８００１３８０００')).toEqual({ text: '手机 {{PHONE}}', counts: { phone: 1 } })
    expect(redact('卡号６２２２０２０２０００１２３４５，谢谢')).toEqual({ text: '卡号{{ACCOUNT_NO}}，谢谢', counts: { account_no: 1 } })
    expect(redact('证件 １１０１０１１９９００３０７４５１Ｘ')).toEqual({ text: '证件 {{ID_CARD}}', counts: { id_card: 1 } })
    expect(redact('mixed 138００１３８０００')).toEqual({ text: 'mixed {{PHONE}}', counts: { phone: 1 } })
  })

  test('takes a mobile number written with one space or hyphen between its groups', () => {
    expect(redact('call 138-0013-8000 today')).toEqual({ text: 'call {{PHONE}} today', counts: { phone: 1 } })
    expect(redact('call 138 0013 8000 today')).toEqual({ text: 'call {{PHONE}} today', counts: { phone: 1 } })
    expect(redact('call +86 138-0013-8000')).toEqual({ text: 'call +86 {{PHONE}}', counts: { phone: 1 } })
  })

  test('takes an account number written in groups with one space or hyphen between them', () => {
    expect(redact('card 6222 0202 0001 2345 678 was charged')).toEqual({ text: 'card {{ACCOUNT_NO}} was charged', counts: { account_no: 1 } })
    expect(redact('card 6222-0202-0001-2345')).toEqual({ text: 'card {{ACCOUNT_NO}}', counts: { account_no: 1 } })
    expect(redact('card 3782 822463 10005')).toEqual({ text: 'card {{ACCOUNT_NO}}', counts: { account_no: 1 } })
  })

  test.each([
    ['three years in a row', '2021 2022 2023'],
    ['three years joined by hyphens', '2021-2022-2023'],
    ['three amounts in a row', '销量 5000 6000 7000 件'],
    ['two six-digit amounts', '预算 100000 200000 元'],
    ['three zero-padded codes', '编号 0001 0002 0003'],
    ['a compact date and a time', '20241228 103000'],
    ['a dated order reference', '订单 20241228-000123'],
  ])('leaves alone %s, grouped digits that add up to fewer than fifteen', (_run, text) => {
    expect(redact(text)).toEqual({ text, counts: {} })
  })

  test('still takes a card number written in groups of four, and with it four four-digit numbers in a row', () => {
    expect(redact('card 6222 0212 3456 7890')).toEqual({ text: 'card {{ACCOUNT_NO}}', counts: { account_no: 1 } })
    expect(redact('2021 2022 2023 2024 这四年')).toEqual({ text: '{{ACCOUNT_NO}} 这四年', counts: { account_no: 1 } })
  })

  test('still takes an unbroken run of twelve or more digits, alone or as the head of a grouped number', () => {
    expect(redact('stamp 1735344000000')).toEqual({ text: 'stamp {{ACCOUNT_NO}}', counts: { account_no: 1 } })
    expect(redact('card 622202123456 7890')).toEqual({ text: 'card {{ACCOUNT_NO}}', counts: { account_no: 1 } })
    expect(redact('run 1234567890123 45')).toEqual({ text: 'run {{ACCOUNT_NO}} 45', counts: { account_no: 1 } })
  })

  test('takes an address written with a fullwidth at sign', () => {
    expect(redact('write to pat.lee＠mail.example.org please')).toEqual({ text: 'write to {{EMAIL}} please', counts: { email: 1 } })
  })

  test('leaves alone a date range, a list of short numbers, groups two spaces apart, and a grouped run shorter than twelve digits', () => {
    const text = 'from 2026-01-01 2026-12-31, sizes 100 200 300 400, parts 6222  0202  0001  2345, code 1234 5678 901'

    expect(redact(text)).toEqual({ text, counts: {} })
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

describe('the default formats', () => {
  test.each([
    ['a megabyte of digits', '1'.repeat(1_000_000)],
    ['a megabyte of grouped digits', '1234 '.repeat(200_000)],
    ['a megabyte of eleven-digit groups', `${'1'.repeat(11)} `.repeat(83_333)],
    ['a megabyte of grouped runs one digit short of an account', '1234 1234 123456x'.repeat(61_680)],
    ['a megabyte of four-digit groups a letter ends', `${'1234 '.repeat(200_000)}x`],
    ['a megabyte of almost-mobile numbers', '138-0013-800 '.repeat(76_923)],
    ['a megabyte of at signs', 'a@'.repeat(500_000)],
    ['a megabyte of dotted names after an at sign', `a@${'a.'.repeat(500_000)}`],
    ['a megabyte of dotted names before an at sign', `${'a.'.repeat(500_000)}@`],
  ])('take a time that grows with the text and no faster on %s', (_input, text) => {
    const startedAt = performance.now()

    redact(text)

    // Each takes some tens of milliseconds; a pattern that backtracks over a megabyte takes minutes.
    expect(performance.now() - startedAt).toBeLessThan(5_000)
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

  test('refuses a placeholder that its own format or another one matches, naming both', () => {
    expect(() => compileStudioFlywheelRedactions([{ name: 'member', pattern: 'M-\\d{6}', placeholder: 'M-000000' }])).toThrow(/the placeholder "M-000000" of "member" is matched by the pattern of "member"/u)
    expect(() => compileStudioFlywheelRedactions([{ name: 'member', pattern: 'M-\\d{6}', placeholder: '<13800138000>' }, ...STUDIO_FLYWHEEL_DEFAULT_REDACTIONS]))
      .toThrow(/the placeholder "<13800138000>" of "member" is matched by the pattern of "phone"/u)
  })

  test('accepts the default formats, whose placeholders no default format matches', () => {
    expect(compileStudioFlywheelRedactions(STUDIO_FLYWHEEL_DEFAULT_REDACTIONS).map(redaction => redaction.placeholder)).toEqual(['{{EMAIL}}', '{{ID_CARD}}', '{{ACCOUNT_NO}}', '{{PHONE}}'])
  })
})

describe('studioFlywheelDefaultRedactionsLeftOut', () => {
  test('names the default formats a configured list does not hold', () => {
    const [email, idCard] = STUDIO_FLYWHEEL_DEFAULT_REDACTIONS

    expect(studioFlywheelDefaultRedactionsLeftOut([{ name: 'member', pattern: 'M-\\d{6}', placeholder: '{{MEMBER}}' }, ...email === undefined || idCard === undefined ? [] : [email, idCard]])).toEqual(['account_no', 'phone'])
  })

  test('names none for the defaults themselves, with or without a format added', () => {
    expect(studioFlywheelDefaultRedactionsLeftOut(STUDIO_FLYWHEEL_DEFAULT_REDACTIONS)).toEqual([])
    expect(studioFlywheelDefaultRedactionsLeftOut([{ name: 'member', pattern: 'M-\\d{6}', placeholder: '{{MEMBER}}' }, ...STUDIO_FLYWHEEL_DEFAULT_REDACTIONS])).toEqual([])
  })
})
