import { describe, expect, test } from 'vitest'
import { checkEmail, checkName, checkPassword, checkPhone, checkRinggit, checkText, normalizePhone } from '../lib/validation'

describe('form validation rules (same as the server)', () => {
  test('Malaysian phone numbers in any common format', () => {
    expect(normalizePhone('012-345 6789')).toBe('+60123456789')
    expect(normalizePhone('+60 11-2345 6789')).toBe('+601123456789')
    expect(normalizePhone('03-1234 5678')).toBe('+60312345678')
    expect(normalizePhone('12345')).toBeNull()
    expect(checkPhone('+65 9123 4567')).toBe('') // another country, written with its country code
    expect(checkPhone('+65 12')).toContain('country code')
    expect(normalizePhone('+65 9123 4567')).toBe('+6591234567')
    expect(checkPhone('')).toBe('Enter the phone number.')
    expect(checkPhone('0123456789')).toBe('')
  })

  test('Malaysian mobile numbers have the right length for their prefix', () => {
    expect(checkPhone('011-2345 6789')).toBe('') // 011 and 015 have one more digit
    expect(checkPhone('015-4600 1234')).toBe('')
    expect(checkPhone('01234567890')).toContain('valid Malaysian') // one digit too many for 012
    expect(checkPhone('011-234 5678')).toContain('valid Malaysian') // one digit short for 011
  })

  test('names allow Malaysian name forms but not digits or symbols', () => {
    for (const ok of ['Miki Lim', 'Rajesh a/l Kumar', 'Nur Aisyah binti Ahmad', '陈小明', "O'Neil"]) expect(checkName(ok)).toBe('')
    expect(checkName('Miki123')).toContain('only contain letters')
    // the alias and bracket forms are allowed, and the message lists every character that is
    expect(checkName('Lim Ah Kow @ David Lim')).toBe('')
    expect(checkName('Siti (Aisyah)')).toBe('')
    expect(checkName('Miki_Lim')).toBe("Full name can only contain letters, spaces and . ' - / @ ( )")
    expect(checkName('M')).toContain('at least 2')
    expect(checkName('a'.repeat(61), "Child's name", 60)).toContain('60 characters')
  })

  test('email and password', () => {
    expect(checkEmail('miki@example.com')).toBe('')
    expect(checkEmail('miki@')).toContain('valid email')
    // addresses the server refuses are refused here too, before anything is sent
    for (const bad of ['a@b.c', 'user@domain..com', '.user@gmail.com', 'us..er@gmail.com', 'user@gmail.c0m', 'user@-domain.com']) expect(checkEmail(bad)).toContain('valid email')
    for (const ok of ["o'neil+tutor@mail.example.my", 'A_b-c.d@sub.example.com']) expect(checkEmail(ok)).toBe('')
    expect(checkPassword('пароль123')).toBe('') // a letter in any script counts as a letter
    expect(checkPassword('12345678')).toContain('letter and a number')
    expect(checkPassword('Parent1234')).toBe('')
    expect(checkPassword('short1')).toContain('at least 8')
    expect(checkPassword('onlyletters')).toContain('letter and a number')
    expect(checkPassword(`${'a'.repeat(72)}1`)).toContain('72 characters')
    expect(checkPassword(`A1${'界'.repeat(23)}`)).toBe('')
    expect(checkPassword(`A1${'界'.repeat(24)}`)).toContain('UTF-8 bytes')
  })

  test('ringgit amounts and text length', () => {
    expect(checkRinggit('50')).toBe('')
    expect(checkRinggit('50.5')).toBe('')
    expect(checkRinggit('50.555', 'Proposed price')).toContain('2 decimal places')
    expect(checkRinggit('0', 'Proposed price')).toContain('more than RM0')
    expect(checkRinggit('1001', 'Proposed price')).toContain('RM1000')
    expect(checkText('short', { label: 'The description', min: 10 })).toContain('at least 10')
    expect(checkText('x'.repeat(201), { label: 'Message', max: 200 })).toContain('200 characters')
  })

  test('money rejects sub-sen amounts and non-decimal or nonnumeric input', () => {
    for (const value of ['0.000000001', '0.001', 0.000000001]) expect(checkRinggit(value)).toContain('at least RM0.01')
    for (const value of ['1e2', '0x32', '50.500']) expect(checkRinggit(value)).toContain('2 decimal places')
    for (const value of [true, [], {}, NaN, Infinity, 'abc']) expect(checkRinggit(value)).toContain('Enter a valid')
    expect(checkRinggit('   ')).toBe('Enter the amount.')
    expect(checkRinggit('0.01')).toBe('')
    expect(checkRinggit(' 50.50 ')).toBe('')
  })
})
