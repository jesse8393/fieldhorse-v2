import { describe, expect, it } from 'vitest'
import { moneyHasNoRecords } from './noRecords.ts'
import type { InvoicesBundle } from '../../lib/queries.ts'

const empty: InvoicesBundle = { jobs: [], payments: [], invoices: [], openInvoices: [], settledInvoices: [], changeOrders: [] }

describe('moneyHasNoRecords (craft-phone-m3)', () => {
  it('is true for a company with nothing yet', () => {
    expect(moneyHasNoRecords(empty, 0)).toBe(true)
  })

  it('is false until the money has loaded', () => {
    expect(moneyHasNoRecords(undefined, 0)).toBe(false)
    expect(moneyHasNoRecords(null, 0)).toBe(false)
  })

  it('is false with a job, an invoice, a payment or a quote waiting', () => {
    expect(moneyHasNoRecords({ ...empty, jobs: [{ id: 'c-1' } as InvoicesBundle['jobs'][number]] }, 0)).toBe(false)
    expect(moneyHasNoRecords({ ...empty, invoices: [{ id: 'i-1' } as InvoicesBundle['invoices'][number]] }, 0)).toBe(false)
    expect(moneyHasNoRecords({ ...empty, settledInvoices: [{ id: 'i-2' } as NonNullable<InvoicesBundle['settledInvoices']>[number]] }, 0)).toBe(false)
    expect(moneyHasNoRecords({ ...empty, payments: [{ id: 'p-1' } as InvoicesBundle['payments'][number]] }, 0)).toBe(false)
    expect(moneyHasNoRecords(empty, 1)).toBe(false)
  })
})
