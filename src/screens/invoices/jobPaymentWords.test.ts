import { describe, expect, it } from 'vitest'
import { jobPaymentWords } from './jobPaymentWords.ts'

const deposit = { title: 'Deposit, shop slab', sequence_number: 1053, status: 'sent' }

describe('jobPaymentWords', () => {
  it('names the invoice a part payment counts toward and what it leaves', () => {
    expect(jobPaymentWords({ invoices: [{ invoice: deposit, amount: 2000, left: 7540 }], rest: 0 }))
      .toBe('Counts toward Deposit, shop slab, leaving $7,540.00 owed on it.')
  })

  it('says an invoice is paid in full and where the rest goes', () => {
    expect(jobPaymentWords({ invoices: [{ invoice: deposit, amount: 9540, left: 0 }], rest: 2460 }))
      .toBe('Pays Deposit, shop slab in full. The other $2,460.00 counts toward work not invoiced yet.')
  })

  it('walks several invoices oldest first', () => {
    expect(jobPaymentWords({
      invoices: [
        { invoice: deposit, amount: 9540, left: 0 },
        { invoice: { title: 'Draw 2', status: 'draft' }, amount: 1000, left: 4000 }
      ],
      rest: 0
    })).toBe('Pays Deposit, shop slab in full, then counts toward the draft Draw 2, leaving $4,000.00 owed on it.')
  })

  it('says so when no invoice is open', () => {
    expect(jobPaymentWords({ invoices: [], rest: 500 })).toBe('No invoice is open, so it counts toward work not invoiced yet.')
    expect(jobPaymentWords({ invoices: [], rest: 0 })).toBe('')
  })
})
