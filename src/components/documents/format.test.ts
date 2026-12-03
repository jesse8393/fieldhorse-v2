import { describe, expect, it } from 'vitest'
import { money, trustLine } from './format.ts'
import { moneyCents } from '../../lib/format.ts'

// formats-6: the customer documents print money the way the PDF does,
// always with cents, so "$6,400 of $12,800 collected" never sits under
// "AMOUNT DUE $6,400.00" on the same invoice.
describe('document money', () => {
  it('prints whole amounts with .00', () => {
    expect(money(6400)).toBe('$6,400.00')
    expect(money(46_200)).toBe('$46,200.00')
    expect(money(0)).toBe('$0.00')
  })

  it('prints cents the same with or without the cents option', () => {
    expect(money(6400, { cents: false })).toBe('$6,400.00')
    expect(money(6400, { cents: true })).toBe('$6,400.00')
    expect(money(12_499.5)).toBe('$12,499.50')
  })

  it('matches the app formatter for every kind of input', () => {
    for (const n of [0, 6400, 6400.5, 1234.567, -1200, '12345.5', null, undefined, 'abc']) {
      expect(money(n as never)).toBe(moneyCents(n as never))
    }
  })
})

// first-impression-16: one sentence for the license number and the insured
// line from Settings, printed under the company name on every quote
// template and on the quote PDF.
describe('the license and insured line', () => {
  it('joins both when both are set', () => {
    expect(trustLine({ insured_text: 'Licensed and insured', license_number: 'TN 74211' })).toBe('Licensed and insured, license TN 74211')
  })

  it('prints only the part that is filled in', () => {
    expect(trustLine({ insured_text: ' Licensed and insured ', license_number: '' })).toBe('Licensed and insured')
    expect(trustLine({ insured_text: null, license_number: ' TN 74211 ' })).toBe('License TN 74211')
    expect(trustLine({})).toBe('')
    expect(trustLine(null)).toBe('')
  })

  it('does not say license twice when the number was typed with the word', () => {
    expect(trustLine({ license_number: 'License #TN 74211' })).toBe('License #TN 74211')
    expect(trustLine({ insured_text: 'Fully insured', license_number: 'Lic. 74211' })).toBe('Fully insured, Lic. 74211')
  })
})
