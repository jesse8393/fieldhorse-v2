import { describe, expect, it } from 'vitest'
import { amountChoices, amountText, startingChoice, termsDeposit } from './invoiceAmounts.ts'

// flows-ops-14 and flows-sales-m3: the amounts New invoice offers for a job.

const labels = (list: ReturnType<typeof amountChoices>) => list.map((c) => c.label)
const byKey = (list: ReturnType<typeof amountChoices>, key: string) => list.find((c) => c.key === key)

describe('amountChoices', () => {
  it('offers a tenth, a quarter, half and the balance of a job with one invoice out', () => {
    // A $31,800.00 contract with a $9,540.00 deposit already invoiced.
    const list = amountChoices({ contractTotal: 31800, uninvoiced: 22260, invoiceCount: 1, deposit: null, jobTitle: 'Shop slab' })
    expect(labels(list)).toEqual(['10%', '25%', '50%', 'Balance'])
    expect(list.map((c) => c.amount)).toEqual([3180, 7950, 15900, 22260])
    // A share is the next installment; the rest of the contract is the final bill.
    expect(byKey(list, 'p25')?.name).toBe('Draw 2')
    expect(byKey(list, 'balance')?.name).toBe('Final balance')
  })

  it('never offers more than what is left to invoice', () => {
    // $10,000.00 contract, $7,000.00 invoiced: half would be $5,000.00.
    const list = amountChoices({ contractTotal: 10000, uninvoiced: 3000, invoiceCount: 2, deposit: null, jobTitle: 'Patio' })
    expect(labels(list)).toEqual(['10%', '25%', 'Balance'])
    expect(Math.max(...list.map((c) => c.amount))).toBe(3000)
  })

  it('splits to the cent the way the payment terms do', () => {
    const list = amountChoices({ contractTotal: 12345.5, uninvoiced: 12345.5, invoiceCount: 0, deposit: null, jobTitle: 'Driveway' })
    expect(byKey(list, 'p25')?.amount).toBe(3086.38)
    expect(byKey(list, 'p10')?.amount).toBe(1234.55)
  })

  it('leads with the deposit from the terms while nothing is invoiced', () => {
    const deposit = termsDeposit({ contractTotal: 11925, termsText: '30% deposit, balance due on completion.', fromQuote: true })
    expect(deposit).toEqual({ amount: 3577.5, pct: 30 })
    const list = amountChoices({ contractTotal: 11925, uninvoiced: 11925, invoiceCount: 0, deposit, jobTitle: 'Concrete driveway' })
    expect(labels(list)).toEqual(['Deposit', '10%', '25%', '50%', 'Balance'])
    expect(byKey(list, 'deposit')).toMatchObject({ amount: 3577.5, name: 'Deposit' })
    // The whole of a job with nothing invoiced is named for the job.
    expect(byKey(list, 'balance')?.name).toBe('Concrete driveway')
    expect(startingChoice(list)?.key).toBe('deposit')
  })

  it('drops the deposit once an invoice exists, and starts on the balance', () => {
    const deposit = termsDeposit({ contractTotal: 11925, termsText: '30% deposit', fromQuote: true })
    const list = amountChoices({ contractTotal: 11925, uninvoiced: 8347.5, invoiceCount: 1, deposit, jobTitle: 'Concrete driveway' })
    expect(labels(list)).toEqual(['10%', '25%', '50%', 'Balance'])
    expect(startingChoice(list)?.key).toBe('balance')
  })

  it('shows one chip when two would fill the same amount', () => {
    // A 50% deposit and the 50% share are the same money.
    const deposit = termsDeposit({ contractTotal: 8000, termsText: '', fromQuote: true })
    const list = amountChoices({ contractTotal: 8000, uninvoiced: 8000, invoiceCount: 0, deposit, jobTitle: 'Walk' })
    expect(labels(list)).toEqual(['Deposit', '10%', '25%', 'Balance'])
  })

  it('offers nothing when the contract is unknown or fully invoiced', () => {
    expect(amountChoices({ contractTotal: null, uninvoiced: 0, invoiceCount: 0, deposit: null, jobTitle: 'Job' })).toEqual([])
    expect(amountChoices({ contractTotal: 12800, uninvoiced: 0, invoiceCount: 2, deposit: null, jobTitle: 'Job' })).toEqual([])
  })
})

describe('termsDeposit', () => {
  it('reads a dollar deposit', () => {
    expect(termsDeposit({ contractTotal: 20000, termsText: '$2,500 deposit due at signing.', fromQuote: false })).toEqual({ amount: 2500, pct: null })
  })

  it('reads none when the terms say so or name no deposit', () => {
    expect(termsDeposit({ contractTotal: 20000, termsText: 'No deposit. Net 30.', fromQuote: true })).toBeNull()
    expect(termsDeposit({ contractTotal: 20000, termsText: '50% down at rough in.', fromQuote: true })).toBeNull()
  })

  it('applies the default half only to a job that came from a quote', () => {
    expect(termsDeposit({ contractTotal: 8000, termsText: null, fromQuote: true })).toEqual({ amount: 4000, pct: 50 })
    expect(termsDeposit({ contractTotal: 8000, termsText: null, fromQuote: false })).toBeNull()
  })
})

describe('amountText', () => {
  it('keeps whole dollars short and cents to two places', () => {
    expect(amountText(22260)).toBe('22260')
    expect(amountText(3577.5)).toBe('3577.50')
    expect(amountText(0)).toBe('')
  })
})
