import { describe, expect, it } from 'vitest'
import { groupMoney, holdsNumber, keyboardHints, moneyTyped, phoneAtRest } from './fieldInput.ts'

describe('holdsNumber', () => {
  it('is true for number fields and number keyboards only', () => {
    expect(holdsNumber('number', undefined)).toBe(true)
    expect(holdsNumber('text', 'decimal')).toBe(true)
    expect(holdsNumber(undefined, 'numeric')).toBe(true)
    expect(holdsNumber('tel', 'tel')).toBe(false)
    expect(holdsNumber(undefined, undefined)).toBe(false)
  })
})

describe('groupMoney', () => {
  it('groups thousands and shows cents', () => {
    expect(groupMoney('125000')).toBe('125,000.00')
    expect(groupMoney('1240.5')).toBe('1,240.50')
    expect(groupMoney('33100.75')).toBe('33,100.75')
    expect(groupMoney('0')).toBe('0.00')
    expect(groupMoney('.5')).toBe('0.50')
    expect(groupMoney('007')).toBe('7.00')
    expect(groupMoney('-12.34')).toBe('-12.34')
  })

  it('never rounds what was typed', () => {
    expect(groupMoney('1333.333')).toBe('1,333.333')
  })

  it('leaves an empty field and anything that is not a figure as it is', () => {
    expect(groupMoney('')).toBe('')
    expect(groupMoney('.')).toBe('.')
    expect(groupMoney('12a')).toBe('12a')
  })
})

describe('moneyTyped', () => {
  it('keeps digits and the first point of what is typed or pasted', () => {
    expect(moneyTyped('1240.5')).toBe('1240.5')
    expect(moneyTyped('$1,240.50')).toBe('1240.50')
    expect(moneyTyped('12a')).toBe('12')
    expect(moneyTyped('1.2.3')).toBe('1.23')
    expect(moneyTyped('25.')).toBe('25.')
    expect(moneyTyped('.5')).toBe('.5')
    expect(moneyTyped('')).toBe('')
  })

  it('keeps a leading minus, so a credit is refused by its screen rather than saved as a charge', () => {
    expect(moneyTyped('-40')).toBe('-40')
    expect(moneyTyped(' -$1,240.50')).toBe('-1240.50')
    expect(moneyTyped('4-0')).toBe('40')
  })

  it('never cuts what was typed after the point', () => {
    expect(moneyTyped('0.125')).toBe('0.125')
  })
})

describe('keyboardHints', () => {
  it('capitalises every word of a name, a company and an address', () => {
    for (const label of ['Name', 'Company', 'Address', 'Company name', 'Your full name', 'Approved by', 'Customer name, as signed', 'Partner name', 'Job address', 'Site address']) {
      expect(keyboardHints(undefined, label), label).toEqual({ autoCapitalize: 'words' })
    }
  })

  it('leaves titles, notes and other text to the keyboard', () => {
    for (const label of ['Title', 'Notes', 'Scope', 'What they need', 'Trade', 'Email address', 'Website', 'File name']) {
      expect(keyboardHints(undefined, label), label).toEqual({})
    }
    expect(keyboardHints('text', undefined)).toEqual({})
  })

  it('asks for the email, phone and web keyboards, with no capitals or correction', () => {
    expect(keyboardHints('email', 'Email')).toEqual({ autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, inputMode: 'email' })
    expect(keyboardHints('url', 'Website')).toEqual({ autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, inputMode: 'url' })
    expect(keyboardHints('tel', 'Phone')).toEqual({ autoCorrect: 'off', spellCheck: false, inputMode: 'tel' })
  })

  it('asks nothing of dates, numbers and the like', () => {
    expect(keyboardHints('date', 'Date')).toEqual({})
    expect(keyboardHints('number', 'Name')).toEqual({})
  })
})

describe('phoneAtRest', () => {
  it('shows a phone number the one way the app writes it', () => {
    expect(phoneAtRest('6155550142')).toBe('(615) 555-0142')
    expect(phoneAtRest('+1 615 555 0142')).toBe('(615) 555-0142')
    expect(phoneAtRest('615.555.0142')).toBe('(615) 555-0142')
  })

  it('leaves what it cannot format as typed', () => {
    expect(phoneAtRest('555-0101')).toBe('555-0101')
    expect(phoneAtRest('(615) 555-PAVE')).toBe('(615) 555-PAVE')
    expect(phoneAtRest('call after 5')).toBe('call after 5')
    expect(phoneAtRest('')).toBe('')
    expect(phoneAtRest(null)).toBe('')
  })
})
