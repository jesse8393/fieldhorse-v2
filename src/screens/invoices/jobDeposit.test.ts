import { describe, expect, it, vi } from 'vitest'

vi.mock('../../lib/supabase.ts', () => ({ supabase: {} }))

import { depositWords, jobDepositDue } from './jobDeposit.ts'

// flows-sales-m3: the deposit an approved quote's terms ask for shows on the
// job while nothing is invoiced, by the rule New invoice starts on.
describe('jobDepositDue', () => {
  const terms = '30% deposit, balance due on completion.'

  it('is the deposit the terms ask for while nothing is invoiced', () => {
    expect(jobDepositDue({ contractTotal: 11925, termsText: terms, fromQuote: true, invoices: [] }))
      .toEqual({ amount: 3577.5, pct: 30 })
  })

  it('counts a void invoice as nothing invoiced, and any other as invoiced', () => {
    expect(jobDepositDue({ contractTotal: 11925, termsText: terms, fromQuote: true, invoices: [{ status: 'void' }] })).toEqual({ amount: 3577.5, pct: 30 })
    expect(jobDepositDue({ contractTotal: 11925, termsText: terms, fromQuote: true, invoices: [{ status: 'draft' }] })).toBeNull()
  })

  it('is nothing while the invoices are not read, or the job has no price or no deposit', () => {
    expect(jobDepositDue({ contractTotal: 11925, termsText: terms, fromQuote: true, invoices: null })).toBeNull()
    expect(jobDepositDue({ contractTotal: null, termsText: terms, fromQuote: true, invoices: [] })).toBeNull()
    expect(jobDepositDue({ contractTotal: 11925, termsText: 'Net 30.', fromQuote: true, invoices: [] })).toBeNull()
  })

  it('reads blank terms as the default deposit only on a job a quote became', () => {
    expect(jobDepositDue({ contractTotal: 10000, termsText: '', fromQuote: false, invoices: [] })).toBeNull()
    expect(jobDepositDue({ contractTotal: 10000, termsText: '', fromQuote: true, invoices: [] })?.amount).toBeGreaterThan(0)
  })
})

describe('depositWords', () => {
  it('says the deposit, its share and when it is due', () => {
    expect(depositWords({ amount: 3577.5, pct: 30 })).toBe('$3,577.50 deposit, 30% due at approval')
    expect(depositWords({ amount: 2500, pct: null })).toBe('$2,500.00 deposit due at approval')
    expect(depositWords({ amount: 3577.5, pct: 30 }, { short: true })).toBe('$3,577.50, 30% due at approval')
    // Under the gold button on a phone narrower than 360 px, one line.
    expect(depositWords({ amount: 3577.5, pct: 30 }, { short: true, narrow: true })).toBe('$3,577.50, 30%')
    expect(depositWords({ amount: 2500, pct: null }, { short: true, narrow: true })).toBe('$2,500.00')
  })
})
